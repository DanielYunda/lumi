// app.js · el "director". Es el único archivo que habla con ElevenLabs:
// abre la conversación, recibe los eventos y le dice a lumi.js y a ui.js qué hacer.

// Versión exacta del SDK, para que una actualización no cambie nada sin que lo sepamos.
import { Conversation, stripAudioTags } from 'https://esm.sh/@elevenlabs/client@1.38.0';
import * as lumi from './lumi.js';
import * as ui from './ui.js';
import { numerosEnCifras } from './numeros.js';

let conversacion = null;
let conectando = false;
let modoAgente = 'listening'; // lo que dice ElevenLabs: 'speaking' o 'listening'
let saludando = false;
let temporizadorSaludo = null;

// Un error con un mensaje pensado para el usuario.
class ErrorAmigable extends Error {}

// ---------- Client tools: los mismos nombres exactos que en ElevenLabs ----------
const clientTools = {
  cambiar_expresion: ({ expresion }) => {
    const valida = lumi.setExpresion(expresion);
    return valida ? 'ok' : 'expresion_no_valida';
  },
  mostrar_tarjeta: ({ titulo, detalle }) => {
    ui.mostrarTarjeta(String(titulo ?? ''), String(detalle ?? ''));
    return 'tarjeta mostrada';
  },
};

// ---------- Iniciar y terminar la llamada ----------
async function iniciar() {
  if (conversacion || conectando) return;
  conectando = true;
  ui.limpiarAviso();
  ui.ocultarTarjeta();
  ui.limpiarTranscripcion();
  ui.setBotones('conectando');
  ui.mostrarEstado('Conectando con Lumi…');
  lumi.setExpresion('neutral');

  try {
    await pedirMicrofono();
    const signedUrl = await pedirSignedUrl();
    // Si tocaron «Hablar» apenas abrió la página, espera a que Lumi 3D termine de prepararse (máximo 8 s):
    // así cargar el modelo no compite con el audio del saludo, que era lo que trababa la primera llamada.
    await Promise.race([lumi.listo, new Promise((listo) => setTimeout(listo, 8000))]);

    conversacion = await Conversation.startSession({
      signedUrl,
      connectionType: 'websocket', // el signed URL de ElevenLabs es una conexión WebSocket
      clientTools,
      onConnect: alConectar,
      onDisconnect: alDesconectar,
      onError: alError,
      onModeChange: alCambiarModo,
      onMessage: alRecibirMensaje,
      onAgentToolRequest: alPedirHerramienta,
      onGuardrailTriggered: () => lumi.setExpresion('firme'),
      // Letras con su tiempo exacto, avisadas justo cuando cada trozo de audio empieza a sonar.
      onAudioAlignmentPlayback: ({ alignment }) => lumi.recibirAlineacion(alignment),
      // Si el usuario interrumpe, se descartan las letras que ya no se van a decir.
      onInterruption: () => lumi.limpiarAlineacion(),
    });
    lumi.iniciarAnimacion(conversacion);
  } catch (error) {
    console.error('[Lumi] No se pudo iniciar la llamada:', error);
    conversacion = null;
    lumi.detenerAnimacion();
    lumi.setModo('reposo');
    lumi.setExpresion('preocupada');
    ui.mostrarAviso(error instanceof ErrorAmigable ? error.message : 'No pudimos iniciar la llamada. Intenta de nuevo en un momento.');
    ui.mostrarEstado('Toca «Hablar con Lumi» para intentar de nuevo');
    ui.setBotones('listo');
  } finally {
    conectando = false;
  }
}

async function colgar() {
  if (conversacion) await conversacion.endSession();
}

// Se pide el micrófono antes de conectar para poder explicar bien si el usuario lo niega.
async function pedirMicrofono() {
  if (!navigator.mediaDevices?.getUserMedia) {
    throw new ErrorAmigable('Tu navegador no permite usar el micrófono. Prueba con Chrome o Safari actualizados.');
  }
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    stream.getTracks().forEach((pista) => pista.stop()); // solo era para pedir el permiso
  } catch (error) {
    if (error.name === 'NotAllowedError' || error.name === 'SecurityError') {
      throw new ErrorAmigable('Necesito permiso para usar tu micrófono. Actívalo en el candado de la barra de direcciones y vuelve a intentarlo.');
    }
    if (error.name === 'NotFoundError') {
      throw new ErrorAmigable('No encontramos un micrófono. Conecta uno y vuelve a intentarlo.');
    }
    throw new ErrorAmigable('No pudimos usar tu micrófono. Revisa que ninguna otra aplicación lo esté usando.');
  }
}

// Le pide el pase temporal a NUESTRO servidor. La API key de ElevenLabs nunca llega aquí.
async function pedirSignedUrl() {
  // Render se duerme tras unos minutos sin uso y tarda cerca de un minuto en despertar.
  const avisoDespertando = setTimeout(() => {
    ui.mostrarEstado('Despertando a Lumi… puede tardar hasta un minuto');
  }, 4000);

  let respuesta;
  try {
    respuesta = await fetch('/api/signed-url', { signal: AbortSignal.timeout(70000) });
  } catch {
    throw new ErrorAmigable('No pudimos conectar con el servidor. Revisa tu conexión a internet e intenta de nuevo.');
  } finally {
    clearTimeout(avisoDespertando);
  }

  if (respuesta.status === 429) {
    throw new ErrorAmigable('Hay muchas personas hablando con Lumi en este momento. Intenta de nuevo en unos minutos.');
  }
  if (!respuesta.ok) {
    throw new ErrorAmigable('Lumi no está disponible en este momento. Intenta de nuevo en un rato.');
  }
  const datos = await respuesta.json();
  if (!datos.signedUrl) throw new ErrorAmigable('Lumi no está disponible en este momento. Intenta de nuevo en un rato.');
  return datos.signedUrl;
}

// ---------- Eventos de la conversación → estados de Lumi ----------
function alConectar() {
  ui.setBotones('conectado');
  ui.mostrarEstado('En llamada con Lumi');
  // Saluda con la mano unos segundos, aunque ya esté hablando.
  saludando = true;
  lumi.setModo('saludo');
  temporizadorSaludo = setTimeout(() => {
    saludando = false;
    if (conversacion) lumi.setModo(modoAgente === 'speaking' ? 'hablando' : 'escuchando');
  }, 2600);
}

// Si el audio llega con huecos, el SDK avisa "listening" un instante y luego "speaking" otra vez.
// Por eso Lumi espera un poco antes de pasar a "escuchando": así no cambia de pose en medio de su frase.
const ESPERA_ESCUCHAR_MS = 400;
let temporizadorEscuchar = null;
let ultimoFinDeHabla = 0;
export const diagnostico = { cortes: 0 };

function alCambiarModo({ mode }) {
  modoAgente = mode;
  if (mode === 'speaking') {
    // Si volvió a hablar muy poco después de "terminar", fue un corte del audio, no el fin de su turno.
    if (temporizadorEscuchar) {
      clearTimeout(temporizadorEscuchar);
      temporizadorEscuchar = null;
      if (performance.now() - ultimoFinDeHabla < ESPERA_ESCUCHAR_MS) diagnostico.cortes++;
    }
    lumi.setHablando(true);
    ui.mostrarEstado('Lumi está hablando');
    if (!saludando) lumi.setModo('hablando');
  } else {
    ultimoFinDeHabla = performance.now();
    clearTimeout(temporizadorEscuchar);
    temporizadorEscuchar = setTimeout(() => {
      temporizadorEscuchar = null;
      if (modoAgente !== 'listening' || !conversacion) return;
      lumi.setHablando(false);
      ui.mostrarEstado('Te escucho…');
      if (!saludando) lumi.setModo('escuchando');
    }, ESPERA_ESCUCHAR_MS);
  }
}

function alRecibirMensaje({ message, role }) {
  // El texto puede traer etiquetas de audio como [Con calidez]: se quitan antes de mostrarlo.
  // Lumi dice los números con palabras para que la voz los lea bien; en el chat se muestran en cifras.
  const texto = stripAudioTags(message);
  ui.agregarMensaje(role, role === 'user' ? texto : numerosEnCifras(texto));
  // El SDK no avisa cuándo "piensa": si llega tu frase y Lumi aún no habla, está pensando.
  if (role === 'user' && modoAgente === 'listening' && !saludando) {
    lumi.setModo('pensando');
    ui.mostrarEstado('Pensando…');
  }
}

function alPedirHerramienta(peticion) {
  const nombre = peticion?.tool_name;
  if (nombre === 'consultar_cuenta' || nombre === 'registrar_falla') {
    if (!saludando) lumi.setModo('pensando');
    ui.mostrarEstado(nombre === 'registrar_falla' ? 'Registrando tu reporte…' : 'Consultando tu cuenta…');
  }
}

function alError(mensaje) {
  console.error('[Lumi] Error de la conversación:', mensaje);
  lumi.setExpresion('preocupada');
  ui.mostrarAviso('Hubo un problema con la conexión. Si la llamada se corta, toca «Hablar con Lumi» para intentar de nuevo.');
}

function alDesconectar(detalles) {
  conversacion = null;
  clearTimeout(temporizadorSaludo);
  clearTimeout(temporizadorEscuchar);
  temporizadorEscuchar = null;
  saludando = false;
  modoAgente = 'listening';
  lumi.setHablando(false);
  lumi.detenerAnimacion();
  ui.setBotones('listo');

  if (detalles?.reason === 'error') {
    lumi.setModo('reposo');
    lumi.setExpresion('preocupada');
    ui.mostrarEstado('La llamada se interrumpió');
    ui.mostrarAviso('Lumi perdió la conexión. Revisa tu internet y toca «Hablar con Lumi» para intentar de nuevo.');
    return;
  }

  // Se despide con la mano y vuelve a reposo.
  lumi.setModo('despedida');
  ui.mostrarEstado('Llamada terminada. ¡Gracias por hablar con Lumi!');
  setTimeout(() => {
    if (!conversacion) lumi.setModo('reposo');
  }, 2600);
}

// ---------- Bonus · interacción no verbal ----------
// Los ojos siguen el cursor o el dedo.
window.addEventListener('pointermove', (evento) => lumi.mirarHacia(evento.clientX, evento.clientY));

// Si el usuario toca a Lumi, ella lo nota en la conversación.
let ultimoToque = 0;
lumi.elemento.addEventListener('click', () => {
  lumi.reaccionarAlToque();
  const ahora = Date.now();
  if (conversacion && ahora - ultimoToque > 5000) {
    ultimoToque = ahora;
    conversacion.sendContextualUpdate('El usuario tocó a Lumi en la pantalla.');
  }
});

// ---------- Modo depuración: agrega ?depurar a la dirección para ver el lipsync en vivo ----------
if (new URLSearchParams(location.search).has('depurar')) {
  const panel = document.createElement('pre');
  panel.style.cssText = 'position:fixed;top:8px;left:8px;z-index:50;margin:0;padding:8px 10px;'
    + 'background:rgba(0,0,0,.75);color:#5ee6d0;font:12px/1.4 monospace;border-radius:8px;pointer-events:none';
  document.body.append(panel);
  setInterval(() => {
    const m = lumi.medidas;
    panel.textContent = `volumen  ${m.volumen.toFixed(3)}\nboca     ${m.boca.toFixed(2)}\n`
      + `visema   ${m.visema}\nfuente   ${m.fuente} ${m.letra ? `«${m.letra}»` : ''}\n`
      + `alineaciones recibidas ${m.alineaciones}\ncortes de audio ${diagnostico.cortes}`;
  }, 100);
}

// ---------- Arranque ----------
ui.alHablar(iniciar);
ui.alColgar(colgar);
ui.iniciarSubtitulos();
window.addEventListener('pagehide', () => { conversacion?.endSession(); });
