// lumi.js · el cuerpo de Lumi: Three.js dibuja el modelo 3D hecho en Blender (modelo/lumi.glb).
//
// app.js (el director) solo usa estas funciones: setModo, setExpresion, setHablando,
// recibirAlineacion, iniciarAnimacion… No sabe si el cuerpo es 3D, un dibujo o un video.
//
// La boca: el motor de lipsync (js/lipsync.js) decide la forma y el dibujo (js/boca.js) la traza.
// Ese dibujo se pinta en una textura pegada a la cara del modelo (una "calcomanía" curva hecha en
// Blender): así la boca tiene el estilo plano de la hoja de personaje, con dientes y lengua.
//
// Las 4 capas de animación:
//   1 · Vida      respira, cambia el peso de pie, mira alrededor, parpadea y el rayo brilla, SIEMPRE
//   2 · Estado    la pose según el modo (saludo, escuchando, pensando…)
//   3 · Voz       la boca (lipsync) y gestos con las manos que siguen el ritmo de lo que dice
//   4 · Reacción  cejas, boca y POSTURA según la expresión (feliz, preocupada, sorprendida, firme)

import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { crearLipsync, VISEMAS, acercar } from './lipsync.js';
import { trazarBoca, BOCAS_EXPRESION, COLORES, GROSOR_BORDE } from './boca.js';

const contenedor = document.getElementById('lumi3d');
const lienzo = document.getElementById('lienzo-3d');
const cargando = document.getElementById('cargando-3d');

const MODOS = new Set(['reposo', 'saludo', 'escuchando', 'pensando', 'hablando', 'despedida']);
const EXPRESIONES = new Set(['feliz', 'preocupada', 'neutral', 'sorprendida', 'firme']);
const SIN_MOVIMIENTO = matchMedia('(prefers-reduced-motion: reduce)').matches;

// ---------- Tiempos de suavizado (ms): nada salta, todo se acerca a su objetivo ----------
const TAU_CARA = 120;   // cejas y boca de la expresión
const TAU_HABLA = 90;   // pasar de la boca de la expresión a la boca que habla
const TAU_MIRADA = 250; // la cabeza sigue el cursor o el dedo
const TAU_CAMBIO_MIRADA = 500; // pasar de mirar el cursor a mirar según la animación (y al revés)
const TAU_GOLPE = 130;  // el ritmo de las manos y la cabeza: sigue las palabras, no cada sílaba

// Cejas de cada expresión: formas (shape keys) del modelo.
const CEJAS = {
  neutral: {},
  feliz: { cejas_feliz: 1 },
  preocupada: { cejas_preocupada: 1 },
  sorprendida: { cejas_sorprendida: 1 },
  firme: { cejas_firme: 1 },
};
const FORMAS_CEJAS = ['cejas_feliz', 'cejas_preocupada', 'cejas_sorprendida', 'cejas_firme'];

// Zona del plano de boca.js (300 × 480) que cubre la calcomanía de la boca.
// Debe ser la misma que LIENZO en lumi-3d/crear_lumi.py.
const LIENZO = { x: 120, y: 166, ancho: 60, alto: 36 };

// ---------- El cuerpo ----------
// Blender usa Z hacia arriba y Lumi mira hacia -Y; Three.js usa Y hacia arriba y Lumi mira hacia +Z.
const deBlender = (x, y, z) => new THREE.Vector3(x, z, -y);
const LARGO_ANTEBRAZO = 0.208; // del codo a la muñeca, medido en el modelo
const TAU_MANOS = 230;         // las manos viajan hacia su punto
const TAU_CUERPO = 320;        // inclinarse, girar, ladear la cabeza

// Las manos se mueven por PUNTOS: a dónde va cada mano y hacia dónde apunta el codo.
// Los ángulos de hombro y codo se calculan solos en cada cuadro (cinemática inversa de dos huesos).
// Así se piensa en "mano al pecho" y no en grados, y al cambiar de pose la mano viaja derecho
// hacia su nuevo punto, sin dar vueltas raras.
// Coordenadas de Blender en metros: x+ = izquierda de Lumi (L), y- = hacia adelante, z = altura.
const P = (x, y, z, cx, cy, cz) => ({ mano: deBlender(x, y, z), codo: deBlender(cx, cy, cz) });
const espejo = ({ mano, codo }) => ({
  mano: new THREE.Vector3(-mano.x, mano.y, mano.z), codo: new THREE.Vector3(-codo.x, codo.y, codo.z),
});
const ambas = (izquierda) => ({ L: izquierda, R: espejo(izquierda) });

// Postura de cada expresión cuando Lumi no está haciendo otra cosa (neutral = brazos del modelo).
const POSTURAS = {
  relajada: ambas(P(0.33, -0.18, 0.64, 1, 0.3, -0.3)),     // base mientras habla
  feliz: ambas(P(0.40, -0.14, 0.70, 1, 0.2, -0.6)),        // brazos abiertos
  preocupada: ambas(P(0.07, -0.28, 0.86, 1, 0, -1)),       // manos juntas al pecho
  sorprendida: ambas(P(0.30, -0.24, 1.16, 1, 0.2, -0.6)),  // manos arriba
  firme: ambas(P(0.34, 0.02, 0.64, 1, 0.6, 0.2)),          // manos en la cintura
};

// Lo que cada modo pide a una mano en particular (la otra sigue la postura de la expresión).
const MANOS_MODO = {
  saludo: { R: P(-0.517, -0.063, 1.241, -1, 0, -0.6) },
  despedida: { R: P(-0.517, -0.063, 1.241, -1, 0, -0.6) },
  escuchando: { L: P(0.45, -0.10, 1.27, 1, -0.2, -0.5) },           // mano junto a la cabeza
  pensando: {
    R: P(-0.07, -0.37, 1.11, -0.6, -0.4, -1),                       // mano al mentón…
    L: P(-0.02, -0.26, 0.80, 1, 0, -1),                             // …y la otra sostiene el codo
  },
};

// Gestos mientras habla. Cambia de gesto cada 1,5 a 3 segundos.
const GESTOS = {
  abrir: ambas(P(0.44, -0.22, 0.80, 1, 0.3, -0.5)),
  explicarR: { R: P(-0.36, -0.32, 0.82, -1, 0.4, -0.6) },
  explicarL: { L: P(0.36, -0.32, 0.82, 1, 0.4, -0.6) },
  ambas: ambas(P(0.17, -0.33, 0.86, 1, 0, -0.8)),
  yo: { R: P(-0.05, -0.25, 0.90, -1, 0.2, -0.8) },                  // la mano al pecho: "soy Lumi"
  senalar: { R: P(-0.20, -0.45, 0.96, -1, 0, -0.7) },               // hacia quien la escucha
  contar: { L: P(0.20, -0.34, 0.88, 1, 0, -0.8), R: P(-0.06, -0.36, 0.90, -1, 0, -0.8) },
  juntas: ambas(P(0.08, -0.29, 0.82, 1, 0, -1)),
  alto: ambas(P(0.30, -0.24, 1.10, 1, 0.2, -0.6)),
};
// Qué gestos usa según cómo se siente.
const GESTOS_POR_EXPRESION = {
  neutral: ['explicarR', 'abrir', 'ambas', 'explicarL', 'contar', 'senalar', 'yo'],
  feliz: ['abrir', 'explicarR', 'ambas', 'explicarL', 'yo'],
  preocupada: ['juntas', 'explicarR', 'juntas', 'explicarL'],
  sorprendida: ['alto', 'abrir'],
  firme: ['senalar', 'explicarR', 'contar', 'explicarL'],
};
const GIRO_DEL_GESTO = { explicarR: -0.08, explicarL: 0.08, senalar: -0.06, yo: -0.03 };

// El resto del cuerpo: inclinarse (+ hacia adelante), ladear y bajar la cabeza, rebotar.
const CUERPO_EXPRESION = {
  neutral: {},
  feliz: {},
  preocupada: { inclinar: 0.06, cabezaAbajo: 0.12, cabezaLado: 0.06 },
  sorprendida: { inclinar: -0.07, cabezaAbajo: -0.08 },
  firme: { inclinar: -0.02, cabezaAbajo: -0.05 },
};
const CUERPO_MODO = {
  escuchando: { inclinar: 0.05, cabezaLado: -0.16 },                     // se acerca y ladea la cabeza
  pensando: { cabezaAbajo: -0.10, cabezaGiro: -0.12, cabezaLado: 0.10 }, // mira hacia arriba
  hablando: { inclinar: 0.02 },
};

const BRAZOS = ['brazo_sup.L', 'antebrazo.L', 'brazo_sup.R', 'antebrazo.R'];

// ---------- Estado ----------
const motor = crearLipsync();
export const medidas = motor.estado; // para el modo ?depurar (lo lee app.js)
let conversacion = null;
let modoActual = 'reposo';
let expresionActual = 'neutral';
let hablando = false;

let renderer = null;
let camara = null;
let escena = null;
let modelo = null;
let reloj = 0;
let ultimoCuadro = 0;
const huesos = {};
const mallasConFormas = [];
let reposoBrazos = null;   // giro de reposo de cada hueso del brazo
const reposoManos = {};    // dónde quedan las manos en el modelo, sin pose
const manos = {};          // punto actual (suavizado) de cada mano y su codo
const cuerpo = { inclinar: 0, girar: 0, cabezaAbajo: 0, cabezaGiro: 0, cabezaLado: 0 };
let gestoActual = 'abrir';
let cambioDeGesto = 0;
let actividad = 0;         // qué tanto está hablando ahora (para gesticular o relajarse)
let vistazo = { x: 0, y: 0 };
let proximoVistazo = 3000;
let ultimoPuntero = -1e9;
let golpe = 0;             // ritmo de lo que dice, ya suavizado (para manos, cabeza y torso)
const cejas = Object.fromEntries(FORMAS_CEJAS.map((n) => [n, 0]));
// Opacidad de la boca de cada expresión (cambian con un fundido corto).
const bocaCara = { neutral: 1, feliz: 0, preocupada: 0, sorprendida: 0, firme: 0 };
const pesos = { saludo: 0, habla: 0, mirarX: 0, mirarY: 0, cursor: 0 };
let mirada = { x: 0, y: 0 };
let proximoParpadeo = 2000;
let materialRayo = null;
let anillos = [];
let reposoTorso = null;   // giro de reposo del torso y la cabeza, tal como vienen del modelo
let reposoCabeza = null;

// ---------- El contrato (las mismas funciones que js/lumi.js) ----------
export function setModo(modo) {
  if (!MODOS.has(modo)) return;
  modoActual = modo;
  contenedor.dataset.modo = modo; // enciende ondas o burbujas (CSS)
}

export function modo() {
  return modoActual;
}

export function setExpresion(expresion) {
  if (!EXPRESIONES.has(expresion)) return false;
  expresionActual = expresion;
  contenedor.dataset.expresion = expresion;
  return true;
}

export function expresion() {
  return expresionActual;
}

export function setHablando(siHabla) {
  hablando = siHabla;
  if (!siHabla) motor.limpiar();
}

export function recibirAlineacion(alineacion) {
  motor.recibirAlineacion(alineacion);
}

export function limpiarAlineacion() {
  motor.limpiar();
}

// El dibujo nunca se detiene (Lumi respira aunque no haya llamada);
// estas dos funciones solo conectan y desconectan la voz.
export function iniciarAnimacion(conv) {
  conversacion = conv;
}

export function detenerAnimacion() {
  conversacion = null;
  motor.reiniciar();
}

export function mirarHacia(x, y) {
  const caja = contenedor.getBoundingClientRect();
  ultimoPuntero = performance.now();
  mirada = {
    x: limitar((x - (caja.left + caja.width / 2)) / (caja.width / 2), -1, 1),
    y: limitar((y - (caja.top + caja.height * 0.3)) / (caja.height / 2), -1, 1),
  };
}

export function reaccionarAlToque() {
  const anterior = expresionActual;
  setExpresion('sorprendida');
  setTimeout(() => {
    if (expresionActual === 'sorprendida') setExpresion(anterior);
  }, 900);
}

export const elemento = contenedor;

// Se cumple cuando Lumi ya se dibujó por primera vez (modelo cargado y sus materiales preparados),
// o cuando el 3D no pudo cargar. app.js lo espera antes de conectar la llamada: así preparar el 3D
// (una sola vez, al abrir la página) no compite con la voz del saludo.
let avisarListo;
export const listo = new Promise((resolver) => { avisarListo = resolver; });
function marcarListo() {
  avisarListo?.();
  avisarListo = null;
}

// ---------- La boca: un lienzo de dibujo convertido en textura ----------
const lienzoBoca = document.createElement('canvas');
lienzoBoca.width = 320; // suficiente para la boca en pantalla, y la textura que se sube en cada cambio pesa menos
lienzoBoca.height = Math.round(320 * LIENZO.alto / LIENZO.ancho);
const pincel = lienzoBoca.getContext('2d');
const texturaBoca = new THREE.CanvasTexture(lienzoBoca);
texturaBoca.flipY = false; // las coordenadas de textura del .glb ya van de arriba hacia abajo
texturaBoca.colorSpace = THREE.SRGBColorSpace;
// Material sin luces: los colores salen tal cual, planos, como en la hoja de personaje.
const materialBoca = new THREE.MeshBasicMaterial({
  map: texturaBoca, transparent: true, depthWrite: false, toneMapped: false, side: THREE.DoubleSide,
  polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
});
let firmaAnterior = '';

// Pinta la boca con el dibujo de boca.js. Solo repinta si algo cambió.
function pintarBoca(voz) {
  const firma = [pesos.habla, voz.boca, ...VISEMAS.map((v) => voz.mezcla[v]), ...Object.values(bocaCara)]
    .map((x) => x.toFixed(3)).join();
  if (firma === firmaAnterior) return;
  firmaAnterior = firma;

  const escala = lienzoBoca.width / LIENZO.ancho;
  pincel.setTransform(1, 0, 0, 1, 0, 0);
  pincel.clearRect(0, 0, lienzoBoca.width, lienzoBoca.height);
  // Desde aquí se dibuja en las coordenadas de boca.js.
  pincel.setTransform(escala, 0, 0, escala, -LIENZO.x * escala, -LIENZO.y * escala);
  pincel.lineCap = 'round';
  pincel.lineJoin = 'round';

  // Bocas de las expresiones (cuando no habla).
  for (const [nombre, opacidad] of Object.entries(bocaCara)) {
    const alfa = opacidad * (1 - pesos.habla);
    if (alfa < 0.01) continue;
    pincel.globalAlpha = alfa;
    for (const pieza of BOCAS_EXPRESION[nombre]) pintarPieza(pieza);
  }
  // Boca que habla: contorno, lengua, dientes y borde.
  if (pesos.habla > 0.01) {
    pincel.globalAlpha = pesos.habla;
    const boca = trazarBoca(voz);
    const contorno = new Path2D(boca.contorno);
    pincel.fillStyle = COLORES.interior;
    pincel.fill(contorno);
    pincel.save();
    pincel.clip(contorno);
    if (boca.lengua.rx > 0) pintarElipse([boca.lengua.cx, boca.lengua.cy, boca.lengua.rx, boca.lengua.ry], COLORES.lengua);
    pincel.fillStyle = COLORES.dientes;
    pincel.fill(new Path2D(boca.dientesAbajo));
    pincel.fill(new Path2D(boca.dientesArriba));
    pincel.restore();
    pincel.strokeStyle = COLORES.interior;
    pincel.lineWidth = GROSOR_BORDE;
    pincel.stroke(contorno);
  }
  pincel.globalAlpha = 1;
  texturaBoca.needsUpdate = true;
}

// La forma de la boca de la expresión que se pintó último: la lengua se recorta dentro de ella,
// para que nunca asome por fuera (parecía que Lumi sacaba la lengua).
let formaDeExpresion = null;

function pintarPieza(pieza) {
  if (pieza.trazo) {
    pincel.strokeStyle = COLORES.trazo;
    pincel.lineWidth = 4;
    pincel.stroke(new Path2D(pieza.trazo));
  }
  if (pieza.relleno) {
    formaDeExpresion = new Path2D(pieza.relleno);
    pincel.fillStyle = COLORES.interior;
    pincel.fill(formaDeExpresion);
  }
  if (pieza.elipse) {
    const [cx, cy, rx, ry] = pieza.elipse;
    formaDeExpresion = new Path2D();
    formaDeExpresion.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
    pincel.fillStyle = COLORES.interior;
    pincel.fill(formaDeExpresion);
  }
  if (pieza.lengua) {
    pincel.save();
    if (formaDeExpresion) pincel.clip(formaDeExpresion);
    pintarElipse(pieza.lengua, COLORES.lengua);
    pincel.restore();
  }
}

function pintarElipse([cx, cy, rx, ry], color) {
  pincel.fillStyle = color;
  pincel.beginPath();
  pincel.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
  pincel.fill();
}

// ---------- Escena ----------
function crearEscena() {
  try {
    renderer = new THREE.WebGLRenderer({ canvas: lienzo, antialias: true, alpha: true });
  } catch {
    mostrarFallo('Tu navegador no puede mostrar a Lumi en 3D, pero puedes hablar con ella igual.');
    return false;
  }
  renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.NeutralToneMapping;

  escena = new THREE.Scene();
  // Un "cuarto" virtual para los reflejos del barniz del traje y de la cabeza.
  const pmrem = new THREE.PMREMGenerator(renderer);
  escena.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  escena.environmentIntensity = 0.55;

  camara = new THREE.PerspectiveCamera(24, 300 / 480, 0.1, 50);
  camara.position.set(0, 1.12, 5.9);
  camara.lookAt(0, 1.08, 0);

  // Luces: una principal desde adelante y dos de contorno (turquesa y violeta) como en la página.
  escena.add(new THREE.HemisphereLight(0xcfe2ff, 0x1a1640, 0.9));
  const principal = new THREE.DirectionalLight(0xffffff, 1.6);
  principal.position.set(-2, 3, 4);
  escena.add(principal);
  const contornoTurquesa = new THREE.DirectionalLight(0x5ee6d0, 1.4);
  contornoTurquesa.position.set(-3, 2, -2.5);
  escena.add(contornoTurquesa);
  const contornoVioleta = new THREE.DirectionalLight(0x8f7bff, 1.2);
  contornoVioleta.position.set(3, 2, -2.5);
  escena.add(contornoVioleta);

  // Plataforma de luz bajo los pies (en Blender no se exporta: se dibuja aquí).
  const plataforma = new THREE.Group();
  const disco = new THREE.Mesh(new THREE.CircleGeometry(0.62, 64),
    new THREE.MeshStandardMaterial({ color: 0x141640, roughness: 0.3, transparent: true, opacity: 0.8 }));
  disco.rotation.x = -Math.PI / 2;
  plataforma.add(disco);
  for (const [radio, grosor] of [[0.55, 0.012], [0.40, 0.006]]) {
    const anillo = new THREE.Mesh(new THREE.TorusGeometry(radio, grosor, 8, 96),
      new THREE.MeshBasicMaterial({ color: 0x3ff2e3, transparent: true, opacity: 0.9 }));
    anillo.rotation.x = -Math.PI / 2;
    anillo.position.y = 0.005;
    plataforma.add(anillo);
    anillos.push(anillo);
  }
  escena.add(plataforma);

  // El lienzo se adapta al tamaño de su caja (celular o computador).
  new ResizeObserver(() => {
    const { width, height } = contenedor.getBoundingClientRect();
    if (!width || !height) return;
    renderer.setSize(width, height, false);
    camara.aspect = width / height;
    camara.updateProjectionMatrix();
  }).observe(contenedor);

  renderer.setAnimationLoop(cuadro);
  return true;
}

function cargarModelo() {
  new GLTFLoader().load('modelo/lumi.glb', (gltf) => {
    modelo = gltf.scene;
    modelo.traverse((objeto) => {
      if (objeto.isSkinnedMesh || objeto.isMesh) objeto.frustumCulled = false; // los huesos lo mueven
      if (objeto.morphTargetDictionary) mallasConFormas.push(objeto);
      if (objeto.material?.name === 'M_Amarillo') materialRayo = objeto.material;
      if (objeto.material?.name === 'M_Cabeza') brilloPropio(objeto.material);
      // La boca modelada (interior, lengua y dientes) se oculta: la reemplaza la boca pintada.
      if (['M_Boca', 'M_Lengua', 'M_Diente'].includes(objeto.material?.name)) objeto.visible = false;
      if (objeto.material?.name === 'M_BocaLienzo') objeto.material = materialBoca;
    });
    for (const nombre of ['raiz', 'torso', 'cabeza', ...BRAZOS]) {
      // Three.js quita los puntos de los nombres: "brazo_sup.L" llega como "brazo_supL".
      huesos[nombre] = modelo.getObjectByName(nombre)
        ?? modelo.getObjectByName(THREE.PropertyBinding.sanitizeNodeName(nombre));
    }
    if (Object.values(huesos).some((h) => !h)) {
      mostrarFallo('No se pudo preparar a Lumi en 3D, pero puedes hablar con ella igual.');
      return;
    }
    escena.add(modelo);
    reposoTorso = huesos.torso.quaternion.clone();
    reposoCabeza = huesos.cabeza.quaternion.clone();
    prepararBrazos();
    cargando.hidden = true;
    // Modo depuración (?depurar): deja ver los huesos desde la consola para medir el movimiento.
    if (new URLSearchParams(location.search).has('depurar')) window.lumiDepurar = { huesos, modelo };
  }, undefined, (error) => {
    console.error('[Lumi] No se pudo cargar el modelo 3D:', error);
    mostrarFallo('No se pudo cargar a Lumi en 3D. Revisa tu conexión; puedes hablar con ella igual.');
  });
}

// En Blender la cabeza "emite" un poco de su propio color (degradado turquesa → amarillo).
// El formato .glb no guarda ese brillo, así que se agrega aquí al shader del material.
function brilloPropio(material) {
  material.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <emissivemap_fragment>',
      '#include <emissivemap_fragment>\n#ifdef USE_COLOR\n  totalEmissiveRadiance += vColor.rgb * 0.35;\n#endif',
    );
  };
  material.needsUpdate = true;
}

function mostrarFallo(texto) {
  cargando.textContent = texto;
  cargando.hidden = false;
  marcarListo(); // sin 3D la llamada funciona igual: no hay nada que esperar
}

// ---------- Poses: se calculan una vez al cargar ----------
const qTemp = new THREE.Quaternion();
const qPadre = new THREE.Quaternion();
const vTemp = new THREE.Vector3();

// Gira un hueso para que apunte (su eje Y) en una dirección del mundo.
function apuntar(hueso, direccion) {
  hueso.getWorldQuaternion(qTemp);
  const ejeY = new THREE.Vector3(0, 1, 0).applyQuaternion(qTemp);
  const giro = new THREE.Quaternion().setFromUnitVectors(ejeY, direccion.clone().normalize());
  rotarEnMundo(hueso, giro);
}

// Aplica un giro expresado en el mundo a un hueso (que guarda su giro relativo a su padre).
function rotarEnMundo(hueso, giro) {
  hueso.getWorldQuaternion(qTemp);
  qTemp.premultiply(giro);
  hueso.parent.getWorldQuaternion(qPadre);
  hueso.quaternion.copy(qPadre.invert().multiply(qTemp));
  hueso.updateMatrixWorld(true);
}

// Cinemática inversa de dos huesos: dado el hombro, la mano y hacia dónde va el codo,
// encuentra dónde queda el codo (el triángulo hombro-codo-mano con sus dos largos fijos).
function brazoHacia(lado, mano, haciaCodo) {
  const superior = huesos[`brazo_sup.${lado}`];
  const antebrazo = huesos[`antebrazo.${lado}`];
  const hombro = superior.getWorldPosition(new THREE.Vector3());
  const largo1 = antebrazo.getWorldPosition(vTemp).distanceTo(hombro);
  const largo2 = LARGO_ANTEBRAZO;
  const haciaMano = mano.clone().sub(hombro);
  const distancia = limitar(haciaMano.length(), 0.02, largo1 + largo2 - 0.001);
  const dir = haciaMano.normalize();
  const a = (largo1 ** 2 - largo2 ** 2 + distancia ** 2) / (2 * distancia);
  const h = Math.sqrt(Math.max(0, largo1 ** 2 - a ** 2));
  const lateral = haciaCodo.clone().sub(dir.clone().multiplyScalar(haciaCodo.dot(dir))).normalize();
  const codo = hombro.clone().addScaledVector(dir, a).addScaledVector(lateral, h);
  const manoFinal = hombro.clone().addScaledVector(dir, distancia);
  apuntar(superior, codo.clone().sub(hombro));
  apuntar(antebrazo, manoFinal.sub(codo));
}

// Al cargar: guarda el giro de reposo de los brazos y dónde quedan las manos sin pose.
function prepararBrazos() {
  modelo.updateMatrixWorld(true);
  reposoBrazos = Object.fromEntries(BRAZOS.map((n) => [n, huesos[n].quaternion.clone()]));
  for (const lado of ['L', 'R']) {
    const hombro = huesos[`brazo_sup.${lado}`].getWorldPosition(new THREE.Vector3());
    const antebrazo = huesos[`antebrazo.${lado}`];
    const codo = antebrazo.getWorldPosition(new THREE.Vector3());
    const direccion = new THREE.Vector3(0, 1, 0).applyQuaternion(antebrazo.getWorldQuaternion(new THREE.Quaternion()));
    const mano = codo.clone().addScaledVector(direccion, LARGO_ANTEBRAZO);
    const haciaCodo = codo.clone().sub(hombro.clone().add(mano).multiplyScalar(0.5)).normalize();
    reposoManos[lado] = { mano, codo: haciaCodo };
    // "guia" es un punto intermedio que persigue al destino; la mano persigue a la guía.
    manos[lado] = { mano: mano.clone(), codo: haciaCodo.clone(), guia: mano.clone(), guiaCodo: haciaCodo.clone() };
  }
}

// A dónde debe ir cada mano en este momento. Manda, en este orden:
// 1) lo que pide el modo a esa mano (saludar, escuchar, pensar),
// 2) si está hablando, el gesto del momento (más fuerte mientras más habla),
// 3) si no, la postura de su expresión (feliz, preocupada, sorprendida, firme) o el reposo.
function objetivoMano(lado) {
  const delModo = MANOS_MODO[modoActual]?.[lado];
  if (delModo) return delModo;
  if (modoActual === 'hablando') {
    const base = POSTURAS.relajada[lado];
    const gesto = GESTOS[gestoActual]?.[lado] ?? base;
    return { mano: base.mano.clone().lerp(gesto.mano, actividad), codo: base.codo.clone().lerp(gesto.codo, actividad) };
  }
  return POSTURAS[expresionActual]?.[lado] ?? reposoManos[lado];
}

// Elige otro gesto (distinto al actual) de los que van con su expresión.
function elegirGesto(ahora) {
  const opciones = GESTOS_POR_EXPRESION[expresionActual] ?? GESTOS_POR_EXPRESION.neutral;
  let nuevo = gestoActual;
  for (let i = 0; i < 5 && nuevo === gestoActual; i++) nuevo = opciones[Math.floor(Math.random() * opciones.length)];
  gestoActual = nuevo;
  cambioDeGesto = ahora + 1500 + Math.random() * 1500;
}

// Inclinación del torso y de la cabeza: suma lo que pide la expresión, el modo y el gesto.
function objetivoCuerpo() {
  const objetivo = { inclinar: 0, girar: 0, cabezaAbajo: 0, cabezaGiro: 0, cabezaLado: 0 };
  for (const fuente of [CUERPO_EXPRESION[expresionActual], CUERPO_MODO[modoActual]]) {
    for (const [parte, valor] of Object.entries(fuente ?? {})) objetivo[parte] += valor;
  }
  if (modoActual === 'hablando') objetivo.girar += (GIRO_DEL_GESTO[gestoActual] ?? 0) * actividad;
  return objetivo;
}

// ---------- Un cuadro ----------
const ejeX = new THREE.Vector3(1, 0, 0);
const ejeY = new THREE.Vector3(0, 1, 0);
const ejeZ = new THREE.Vector3(0, 0, 1);
const giro = new THREE.Quaternion();
const giro2 = new THREE.Quaternion();
const giroTorso = new THREE.Quaternion();
const pivoteTorso = new THREE.Vector3();
const vMano = new THREE.Vector3();
const vCodo = new THREE.Vector3();
const CENTRO = { x: 0, y: 0 };

// Se dibuja como máximo unas 75 veces por segundo (en 60 Hz, todos los cuadros; en 144 Hz, uno de cada dos).
// Dibujar los 144 no se nota a la vista, pero duplica el trabajo del computador, que lo comparte con el
// hilo que reproduce la voz.
const MS_ENTRE_DIBUJOS = 13;

function cuadro() {
  const ahora = performance.now();
  if (ultimoCuadro && ahora - ultimoCuadro < MS_ENTRE_DIBUJOS) return;
  const dt = ultimoCuadro ? Math.min(100, ahora - ultimoCuadro) : 16.7;
  ultimoCuadro = ahora;
  reloj += dt / 1000;
  const vida = SIN_MOVIMIENTO ? 0 : 1; // con "reducir movimiento" se apaga lo decorativo

  // Capa 3 · Voz: el motor de lipsync.
  const voz = conversacion ? motor.actualizar(conversacion) : motor.estado;

  if (modelo && reposoBrazos) {
    // Qué tanto está hablando: sube rápido cuando habla y baja despacio en las pausas.
    // Se mide con la boca ya suavizada (voz.gesto): con la boca cruda, cada M o P "apagaba" los gestos.
    const conVoz = hablando && voz.gesto > 0.04;
    actividad = acercar(actividad, conVoz ? 1 : 0, conVoz ? 250 : 700, dt);
    if (modoActual === 'hablando') {
      if (ahora > cambioDeGesto) elegirGesto(ahora);
    } else {
      cambioDeGesto = 0;
    }
    // "Golpe": el ritmo de lo que dice. Sale de la boca, que cambia en cada sílaba (7 veces por segundo);
    // usado tal cual, hacía temblar manos, cabeza y torso. Suavizado, queda solo el énfasis de las palabras.
    const golpeCrudo = hablando ? limitar((voz.boca - voz.gesto) * 2, 0, 1) : 0;
    golpe = acercar(golpe, golpeCrudo, TAU_GOLPE, dt);

    const objetivo = objetivoCuerpo();
    for (const parte of Object.keys(cuerpo)) cuerpo[parte] = acercar(cuerpo[parte], objetivo[parte], TAU_CUERPO, dt);

    // Mirada: UNA regla clara, para que no dude entre el cursor y la animación.
    //   - En llamada (cualquier modo menos reposo): te mira a ti. El cursor suele estar sobre los botones,
    //     y si lo siguiera, iría y volvería entre los botones y tú.
    //   - Sin llamada: sigue el cursor mientras lo mueves; si lo dejas quieto 4 s, mira alrededor.
    // El cambio entre "cursor" y "animación" es una mezcla gradual (pesos.cursor), nunca un salto.
    const enLlamada = modoActual !== 'reposo';
    const punteroReciente = ahora - ultimoPuntero < 4000;
    if (!enLlamada && !punteroReciente && ahora > proximoVistazo) {
      vistazo = Math.random() < 0.4 ? CENTRO
        : { x: (Math.random() * 2 - 1) * 0.6, y: (Math.random() * 2 - 1) * 0.3 };
      proximoVistazo = ahora + 2000 + Math.random() * 3500;
    }
    pesos.cursor = acercar(pesos.cursor, !enLlamada && punteroReciente ? 1 : 0, TAU_CAMBIO_MIRADA, dt);
    const animacion = enLlamada ? CENTRO : vistazo;
    pesos.mirarX = acercar(pesos.mirarX, animacion.x + (mirada.x - animacion.x) * pesos.cursor, TAU_MIRADA, dt);
    pesos.mirarY = acercar(pesos.mirarY, animacion.y + (mirada.y - animacion.y) * pesos.cursor, TAU_MIRADA, dt);
    pesos.saludo = acercar(pesos.saludo, modoActual === 'saludo' || modoActual === 'despedida' ? 1 : 0, TAU_MANOS, dt);

    // Todo vuelve al reposo y desde ahí se arma la pose de este cuadro.
    for (const n of BRAZOS) huesos[n].quaternion.copy(reposoBrazos[n]);
    huesos.torso.quaternion.copy(reposoTorso);
    huesos.cabeza.quaternion.copy(reposoCabeza);

    // Capa 1 · Vida: respira, cambia el peso de un pie a otro, rebota si está feliz, salta si se sorprende.
    const respiro = Math.sin(reloj * 2 * Math.PI / 3.4);
    const peso = Math.sin(reloj * 2 * Math.PI / 9);
    modelo.rotation.set(0, Math.sin(reloj * 2 * Math.PI / 7) * 0.06 * vida, peso * 0.02 * vida);
    modelo.position.set(-peso * 0.01 * vida, respiro * 0.003 * vida, 0); // sin saltos: solo respira
    modelo.updateMatrixWorld(true);

    // Capa 2 y 4 · El torso se inclina y gira según el modo, la expresión y el gesto.
    const inclinarTorso = cuerpo.inclinar + respiro * 0.012 * vida + golpe * 0.015;
    giroTorso.setFromAxisAngle(ejeY, cuerpo.girar).multiply(giro2.setFromAxisAngle(ejeX, inclinarTorso));
    huesos.torso.getWorldPosition(pivoteTorso);
    rotarEnMundo(huesos.torso, giroTorso);

    // Brazos: cada mano viaja hacia su punto y los ángulos se calculan solos.
    // Suavizado doble (destino → guía → mano): la mano arranca despacio, acelera y frena al llegar,
    // como un brazo real. Con uno solo, arrancaba de golpe a toda velocidad y se veía un tirón.
    const k = 1 - Math.exp(-dt / (TAU_MANOS / 2));
    for (const lado of ['L', 'R']) {
      const destino = objetivoMano(lado);
      const m = manos[lado];
      m.guia.lerp(destino.mano, k);
      m.guiaCodo.lerp(destino.codo, k).normalize();
      m.mano.lerp(m.guia, k);
      m.codo.lerp(m.guiaCodo, k).normalize();
      vMano.copy(manos[lado].mano);
      vMano.y += respiro * 0.006 * vida;                                    // las manos respiran
      if (modoActual === 'hablando') vMano.y -= golpe * 0.02 * actividad;   // y marcan el ritmo
      // Del espacio del modelo al mundo, siguiendo la inclinación del torso.
      modelo.localToWorld(vMano);
      vMano.sub(pivoteTorso).applyQuaternion(giroTorso).add(pivoteTorso);
      vCodo.copy(manos[lado].codo).transformDirection(modelo.matrixWorld).applyQuaternion(giroTorso);
      brazoHacia(lado, vMano, vCodo);
    }
    // Saludo: la mano se mueve de lado a lado.
    if (pesos.saludo > 0.01) {
      const ola = Math.sin(reloj * 2 * Math.PI * 1.6) * 0.38 * pesos.saludo * (SIN_MOVIMIENTO ? 0.3 : 1);
      rotarEnMundo(huesos['antebrazo.R'], giro.setFromAxisAngle(ejeZ, ola));
    }

    // Cabeza: mira, se inclina según el modo y la expresión, asiente cuando oye tu voz
    // y con cada sílaba fuerte; si está feliz, se mece de lado a lado.
    const mecerse = expresionActual === 'feliz' ? Math.sin(reloj * 2 * Math.PI * 0.8) * 0.06 * vida : 0;
    giro.setFromAxisAngle(ejeY, pesos.mirarX * 0.32 + cuerpo.cabezaGiro);
    giro2.setFromAxisAngle(ejeX, pesos.mirarY * 0.14 + voz.oye * 0.12 + cuerpo.cabezaAbajo + golpe * 0.06);
    giro.multiply(giro2);
    giro2.setFromAxisAngle(ejeZ, cuerpo.cabezaLado + mecerse);
    giro.multiply(giro2);
    rotarEnMundo(huesos.cabeza, giro);

    aplicarFormas(voz, ahora, dt);
  }

  // El rayo y la plataforma brillan; el rayo más cuando Lumi habla.
  const pulso = 0.5 + 0.5 * Math.sin(reloj * 2 * Math.PI / 2.2);
  if (materialRayo) materialRayo.emissiveIntensity = 2.6 + pulso * 1.2 * vida + Math.min(1, voz.boca) * 1.5;
  for (const anillo of anillos) anillo.material.opacity = 0.65 + pulso * 0.3 * vida;

  renderer.render(escena, camara);
  if (modelo && avisarListo) marcarListo(); // primer dibujo con el modelo: ya está todo preparado
}

// Capa 4 · Reacción y capa 3 · Voz: cejas y parpadeo (formas del modelo) y la boca pintada.
function aplicarFormas(voz, ahora, dt) {
  const objetivoCejas = CEJAS[expresionActual] ?? {};
  for (const nombre of FORMAS_CEJAS) cejas[nombre] = acercar(cejas[nombre], objetivoCejas[nombre] ?? 0, TAU_CARA, dt);
  for (const nombre of Object.keys(bocaCara)) {
    bocaCara[nombre] = acercar(bocaCara[nombre], nombre === expresionActual ? 1 : 0, TAU_CARA, dt);
  }
  pesos.habla = acercar(pesos.habla, hablando ? 1 : 0, TAU_HABLA, dt);

  // Parpadeo cada 2,5 a 5 segundos.
  if (ahora > proximoParpadeo + 140) proximoParpadeo = ahora + 2500 + Math.random() * 2500;
  const t = (ahora - proximoParpadeo) / 140;
  const formas = { ...cejas, parpadeo: t >= 0 && t <= 1 ? Math.sin(t * Math.PI) : 0 };

  for (const malla of mallasConFormas) {
    for (const [nombre, valor] of Object.entries(formas)) {
      const i = malla.morphTargetDictionary[nombre];
      if (i !== undefined) malla.morphTargetInfluences[i] = Math.min(1, valor);
    }
  }
  pintarBoca(voz);
}

function limitar(valor, min, max) {
  return Math.max(min, Math.min(max, valor));
}

// ---------- Arranque ----------
if (crearEscena()) cargarModelo();
