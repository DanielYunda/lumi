// lipsync.js · el "oído" de Lumi: decide qué forma tiene la boca y cuánto se abre en cada instante.
// No dibuja nada: entrega números (forma, apertura, ritmo) que js/boca.js convierte en el dibujo
// de la boca y js/lumi.js pinta sobre la cara del modelo 3D. Al no tocar la pantalla, se puede
// probar solo en Node (test/lipsync.test.mjs).

// Las formas de boca (visemas). Basadas en la tabla clásica de animación, adaptadas al español:
//   m  M, B, P, V (en español la V suena como B) → labios juntos
//   a  A                → muy abierta, dientes de arriba y lengua abajo
//   e  E                → abierta y estirada
//   i  I, S, Z, C suave → dientes juntos, labios estirados
//   o  O                → ovalada y alta
//   u  U                → redonda y pequeña
//   f  F                → dientes de arriba sobre el labio de abajo
//   l  L                → abierta, con los dientes a la vista
//   r  R                → dientes un poco separados
export const VISEMAS = ['m', 'a', 'e', 'i', 'o', 'u', 'f', 'l', 'r'];

// ---------- Los números que se ajustan probando ----------
// Los tiempos están en milisegundos (no "por cuadro") para que la boca se mueva igual
// en una pantalla de 60 Hz que en una de 144 Hz.
// "TAU" = lo que tarda en recorrer unos 2/3 del camino hacia donde tiene que ir.
const UMBRAL_SILENCIO = 0.035; // por debajo de este volumen hay silencio: la boca se cierra
const TAU_ABRIR = 40;          // abrir…
const TAU_CERRAR = 55;         // …y cerrar un poco más lento, como una boca real
const TAU_LABIAL = 14;         // M, B, P, F: los labios se juntan de golpe (es lo que más se nota)
const TAU_FORMA = 60;          // pasar de una forma a otra (A → O) sin saltos
const TAU_GESTO = 180;         // los brazos siguen la voz, pero más tranquilos que la boca
const TAU_OYE = 200;           // asentir mientras el usuario habla (lento: el micrófono tiene ruido)
const TAU_PICO = 3300;         // control automático de ganancia: el pico de referencia baja despacio
const PICO_MINIMO = 0.12;      // evita amplificar el ruido cuando la voz es muy baja
const ADELANTO_MS = 45;        // la boca se adelanta un poco al sonido, como en las personas
const ADELANTO_LABIAL_MS = 15; // para M, B, P casi no: el silencio de la P ya viene dentro de su tiempo
const ESPERA_FORMA_MS = 60;    // sin letras: una forma nueva debe mantenerse este tiempo para aceptarse
const COLA_MS = 300;           // después de la última letra, este tiempo cuenta como pausa (no como "sin letras")
const ACENTO = 1.1;            // las vocales con tilde abren un poco más (á, é, í, ó, ú)

// Cuánto abre cada forma, medido en "aperturas de A" (A = 1). Sirve para comparar letras entre sí:
// una consonante junto a una I abre poco; junto a una A, bastante.
const APERTURA = { m: 0, a: 1, e: 0.6, i: 0.3, o: 0.7, u: 0.35, f: 0.08, l: 0.55, r: 0.45 };

// Los dígitos se cambian por su palabra para saber qué forma poner ("5" → "cinco").
const NUMEROS = ['cero', 'uno', 'dos', 'tres', 'cuatro', 'cinco', 'seis', 'siete', 'ocho', 'nueve'];

// reloj: de dónde sale la hora. En la página es performance.now(); las pruebas pasan uno falso.
export function crearLipsync({ reloj = () => performance.now() } = {}) {
  let letras = [];             // { inicio, fin, tipo, visema, fuerza, letra } en tiempo de performance.now()
  let ultimoCuadro = 0;
  let finUltimaLetra = -Infinity; // cuándo termina la última letra recibida
  let boca = 0;                // fuerza de la forma actual: 0 = cerrada, 1 = la forma completa
  let gesto = 0;
  let oye = 0;
  let pico = PICO_MINIMO;
  let visema = 'm';
  let candidato = 'm';
  let candidatoDesde = 0;
  // Mezcla de formas: cuánto de cada visema hay ahora (siempre suma 1). Así se pasa de una a otra sin saltos.
  const mezcla = Object.fromEntries(VISEMAS.map((v) => [v, v === 'm' ? 1 : 0]));

  // Lo que se entrega en cada cuadro (y lo que muestra el modo ?depurar).
  const estado = {
    volumen: 0, boca: 0, gesto: 0, oye: 0, visema: 'm', mezcla,
    fuente: 'volumen', letra: '', alineaciones: 0,
  };

  // ---------- Alineación: qué letra suena en cada momento ----------
  // ElevenLabs manda, junto con cada trozo de audio, las letras y cuándo empieza cada una.
  // El SDK avisa justo cuando ese trozo EMPIEZA A SONAR, así que se puede sincronizar con lo que se oye.
  function recibirAlineacion(alineacion) {
    const chars = alineacion?.chars ?? alineacion?.characters;
    const inicios = alineacion?.char_start_times_ms ?? alineacion?.charStartTimesMs;
    const duraciones = alineacion?.char_durations_ms ?? alineacion?.charDurationsMs;
    if (!Array.isArray(chars) || !Array.isArray(inicios)) return;

    const base = reloj();
    const trozo = [];
    for (let i = 0; i < chars.length; i++) {
      const inicio = base + inicios[i];
      let duracion = duraciones?.[i];
      if (!Number.isFinite(duracion)) duracion = Number.isFinite(inicios[i + 1]) ? inicios[i + 1] - inicios[i] : 60;
      duracion = Math.max(30, duracion);
      const caracter = String(chars[i] ?? '');

      if (/^[0-9]$/.test(caracter)) {
        // Un dígito: su tiempo se reparte entre las letras de su palabra ("5" → c·i·n·c·o).
        const palabra = NUMEROS[Number(caracter)];
        const paso = duracion / palabra.length;
        for (let k = 0; k < palabra.length; k++) {
          const desde = inicio + k * paso;
          trozo.push({ inicio: desde, fin: desde + paso, ...tipoDeLetra(palabra[k], palabra[k + 1], palabra[k - 1]) });
        }
      } else {
        trozo.push({ inicio, fin: inicio + duracion, ...tipoDeLetra(caracter, chars[i + 1], chars[i - 1]) });
      }
    }
    coarticular(trozo);
    for (const letra of trozo) {
      // Fuerza = qué tanto de SU forma se ve (1 = la forma completa).
      letra.fuerza = APERTURA[letra.visema] > 0 ? Math.min(1.15, letra.abertura / APERTURA[letra.visema]) : 0;
    }
    letras.push(...trozo);
    if (trozo.length) finUltimaLetra = Math.max(finUltimaLetra, trozo[trozo.length - 1].fin);
    estado.alineaciones++;
  }

  function limpiar() {
    letras = [];
    finUltimaLetra = -Infinity;
  }

  function reiniciar() {
    limpiar();
    ultimoCuadro = 0;
    boca = 0;
    gesto = 0;
    oye = 0;
    pico = PICO_MINIMO;
    visema = 'm';
    for (const v of VISEMAS) mezcla[v] = v === 'm' ? 1 : 0;
    Object.assign(estado, { volumen: 0, boca: 0, gesto: 0, oye: 0, visema: 'm', fuente: 'volumen', letra: '' });
  }

  // Devuelve la letra que suena AHORA y la que va a sonar en un instante (FUTURO).
  function letrasEn(ahora, futuro) {
    while (letras.length && letras[0].fin < ahora) letras.shift(); // descarta las que ya pasaron
    const actual = letras.length && letras[0].inicio <= ahora ? letras[0] : null;
    const proxima = letras.find((l) => l.fin >= futuro);
    return { actual, proxima: proxima && proxima.inicio <= futuro ? proxima : null };
  }

  // ---------- Una vez por cuadro de la pantalla ----------
  function actualizar(conversacion) {
    const ahora = reloj();
    // Tiempo desde el cuadro anterior (con tope, por si la pestaña estuvo en segundo plano).
    const dt = ultimoCuadro ? Math.min(100, ahora - ultimoCuadro) : 16.7;
    ultimoCuadro = ahora;

    // 1. Volumen de salida (la voz de Lumi), de 0 a 1.
    const volumen = conversacion.getOutputVolume();

    // 2. Control automático de ganancia: se compara con el pico reciente,
    //    así una voz suave y una fuerte abren la boca por igual.
    pico = Math.max(volumen, pico * Math.exp(-dt / TAU_PICO), PICO_MINIMO);
    const nivel = Math.min(1, volumen / pico);
    const hayVoz = volumen >= UMBRAL_SILENCIO;

    // 3. ¿Qué letra toca? La boca se adelanta un poco al sonido (mira la letra de dentro de 45 ms)…
    const { actual, proxima } = letrasEn(ahora, ahora + ADELANTO_MS);
    let letra = proxima ?? actual;
    if (actual?.tipo === 'labial') {
      letra = actual; // …si AHORA suena una M, B, P o F, los labios siguen así hasta que termine
    } else if (letra?.tipo === 'labial' && letra.inicio > ahora + ADELANTO_LABIAL_MS) {
      letra = actual ?? letra; // …y no se cierran antes de tiempo: la vocal de antes alcanza a abrirse
    }
    const esLabial = letra?.tipo === 'labial';
    let objetivo;
    if (esLabial) {
      objetivo = letra.fuerza; // M, B, P: labios juntos SIEMPRE, sin importar el volumen (F: dientes sobre el labio)
      visema = letra.visema;
    } else if (!hayVoz) {
      objetivo = 0; // silencio real: la boca se cierra siempre
      visema = 'm';
    } else if (letra?.visema) {
      objetivo = letra.fuerza * (0.7 + 0.3 * nivel); // la letra decide; el volumen solo matiza
      visema = letra.visema;
    } else if (ahora < finUltimaLetra + COLA_MS) {
      // Entre letras o justo al terminar la frase: es una pausa. Antes aquí se usaba el volumen,
      // que baja despacio (el SDK lo suaviza) y dejaba la boca "aleteando" al final de cada frase.
      objetivo = 0;
      visema = 'm';
    } else {
      objetivo = nivel; // sin letras: solo volumen y forma por frecuencias
      visema = elegirVisemaEstable(conversacion.getOutputByteFrequencyData(), ahora);
    }

    // 4. Todo se mueve con suavidad hacia su objetivo. En M, B, P y F no hay suavidad: es de golpe.
    boca = acercar(boca, objetivo, esLabial ? TAU_LABIAL : (objetivo > boca ? TAU_ABRIR : TAU_CERRAR), dt);
    if (boca < 0.005) boca = 0;
    const tauForma = esLabial ? TAU_LABIAL : TAU_FORMA;
    for (const v of VISEMAS) mezcla[v] = acercar(mezcla[v], v === visema ? 1 : 0, tauForma, dt);
    gesto = acercar(gesto, boca, TAU_GESTO, dt);

    // 5. Volumen de entrada (el usuario): Lumi "asiente" mientras escucha.
    oye = acercar(oye, Math.min(1, conversacion.getInputVolume() * 3), TAU_OYE, dt);

    estado.volumen = volumen;
    estado.boca = boca;
    estado.gesto = gesto;
    estado.oye = oye;
    estado.visema = visema;
    estado.fuente = letra?.visema ? 'letras' : 'volumen';
    estado.letra = letra?.letra ?? '';
    return estado;
  }

  // Sin letras: la forma se elige por bandas de frecuencia (graves, medios, agudos).
  // Para que no parpadee entre formas, una forma nueva debe mantenerse ESPERA_FORMA_MS.
  function elegirVisemaEstable(frecuencias, ahora) {
    const nuevo = elegirVisema(frecuencias);
    if (nuevo !== candidato) {
      candidato = nuevo;
      candidatoDesde = ahora;
    }
    return ahora - candidatoDesde >= ESPERA_FORMA_MS ? candidato : visema;
  }

  return { recibirAlineacion, limpiar, reiniciar, actualizar, estado };
}

// ---------- Letras → tipo de sonido (en español) ----------
// Mira también la letra de al lado, porque en español varias letras cambian según sus vecinas:
//   C antes de E o I suena como S ("cinco"); si no, como K ("casa").
//   U entre Q/G y E/I no suena ("que", "guía"): la boca no se redondea.
//   LL, CH y la Y antes de vocal ("llamar", "mucho", "ya"): dientes casi juntos.
function tipoDeLetra(caracter, siguiente, anterior) {
  const c = String(caracter ?? '').toLowerCase();
  const sig = String(siguiente ?? '').toLowerCase();
  const ant = String(anterior ?? '').toLowerCase();
  if (c.length !== 1) return { tipo: 'pausa', visema: 'm', abertura: 0, letra: c };
  const tilde = 'áéíóú'.includes(c) ? ACENTO : 1;
  const vocalSigue = /[aeiouáéíóú]/.test(sig);
  if ((c === 'u' || c === 'ú') && 'qg'.includes(ant) && ant && /[eiéí]/.test(sig)) {
    return { tipo: 'consonante', visema: null, abertura: null, letra: c }; // U muda
  }
  if (c === 'y' && vocalSigue) return { tipo: 'sibilante', visema: 'i', abertura: 0.18, letra: c };
  if (c === 'l' && (sig === 'l' || ant === 'l')) return { tipo: 'sibilante', visema: 'i', abertura: 0.18, letra: c };
  if ((c === 'c' && sig === 'h') || (c === 'h' && ant === 'c')) return { tipo: 'sibilante', visema: 'i', abertura: 0.15, letra: c };
  if ('aá'.includes(c)) return { tipo: 'vocal', visema: 'a', abertura: 1 * tilde, letra: c };
  if ('eé'.includes(c)) return { tipo: 'vocal', visema: 'e', abertura: 0.6 * tilde, letra: c };
  if ('iíy'.includes(c)) return { tipo: 'vocal', visema: 'i', abertura: 0.3 * tilde, letra: c };
  if ('oó'.includes(c)) return { tipo: 'vocal', visema: 'o', abertura: 0.7 * tilde, letra: c };
  if ('uúüw'.includes(c)) return { tipo: 'vocal', visema: 'u', abertura: 0.35 * tilde, letra: c };
  if ('mbpv'.includes(c)) return { tipo: 'labial', visema: 'm', abertura: 0, letra: c };   // labios juntos
  if (c === 'f') return { tipo: 'labial', visema: 'f', abertura: 0.08, letra: c };         // dientes sobre el labio
  // S, Z y la C suave: dientes juntos y labios estirados.
  if (c === 's' || c === 'z' || (c === 'c' && /[eiéí]/.test(sig))) {
    return { tipo: 'sibilante', visema: 'i', abertura: 0.15, letra: c };
  }
  if (c === 'l') return { tipo: 'liquida', visema: 'l', abertura: null, letra: c }; // forma propia, abre como sus vecinas
  if (c === 'r') return { tipo: 'liquida', visema: 'r', abertura: null, letra: c }; // dientes un poco separados
  if (/[a-zñ]/.test(c)) return { tipo: 'consonante', visema: null, abertura: null, letra: c }; // la decide coarticular()
  if (/\s/.test(c)) return { tipo: 'espacio', visema: null, abertura: null, letra: c };        // entre palabras no se cierra
  if (/[.,;:!?¡¿…"'()«»—–-]/.test(c)) return { tipo: 'pausa', visema: 'm', abertura: 0, letra: c };
  // Símbolos ("$", "%"): no sabemos qué palabra suena, así que manda el volumen.
  return { tipo: 'desconocido', visema: null, abertura: null, letra: c };
}

// Coarticulación: al hablar, las consonantes y los espacios entre palabras toman la forma
// de la vocal que viene (en "la", la boca ya va hacia la A mientras suena la L).
// La apertura nunca pasa la de la vocal más cerrada de al lado: en "cinco", la N queda casi cerrada
// porque viene de una I, aunque después venga una O. La L y la R tienen forma propia, pero abren igual.
function coarticular(trozo) {
  for (let i = 0; i < trozo.length; i++) {
    const letra = trozo[i];
    if (letra.tipo !== 'consonante' && letra.tipo !== 'espacio' && letra.tipo !== 'liquida') continue;
    const siguiente = vocalCercana(trozo, i, +1);
    const anterior = vocalCercana(trozo, i, -1);
    const guia = siguiente ?? anterior;
    const masCerrada = Math.min(siguiente?.abertura ?? 1, anterior?.abertura ?? 1);
    if (letra.tipo !== 'liquida') letra.visema = guia?.visema ?? 'e';
    letra.abertura = 0.15 + 0.4 * (guia ? masCerrada : 0.3); // entre 0.15 (junto a I/U) y 0.55 (junto a A)
  }
}

// Busca la vocal más cercana hacia adelante (+1) o hacia atrás (-1), sin cruzar una pausa.
function vocalCercana(trozo, desde, paso) {
  for (let j = desde + paso; j >= 0 && j < trozo.length && Math.abs(j - desde) <= 4; j += paso) {
    if (trozo[j].tipo === 'vocal') return trozo[j];
    if (trozo[j].tipo === 'pausa') return null;
  }
  return null;
}

// Acerca un valor a su objetivo según el tiempo que pasó (dt), no según el número de cuadros.
export function acercar(actual, objetivo, tau, dt) {
  return actual + (objetivo - actual) * (1 - Math.exp(-dt / tau));
}

function elegirVisema(frecuencias) {
  const n = frecuencias.length;
  if (!n) return 'a';
  const graves = promedio(frecuencias, 0, Math.floor(n * 0.12));
  const medios = promedio(frecuencias, Math.floor(n * 0.12), Math.floor(n * 0.35));
  const agudos = promedio(frecuencias, Math.floor(n * 0.35), n);
  // Los graves siempre tienen más energía en la voz, así que se compensan con pesos.
  const g = graves * 0.85;
  const m = medios * 1.0;
  const a = agudos * 1.9;
  if (g >= m && g >= a) return 'o';
  if (a >= m && a >= g) return 'e';
  return 'a';
}

function promedio(datos, desde, hasta) {
  let suma = 0;
  for (let i = desde; i < hasta; i++) suma += datos[i];
  return hasta > desde ? suma / (hasta - desde) : 0;
}
