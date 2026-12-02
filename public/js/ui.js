// ui.js · todo lo de la pantalla que no es Lumi: estado, avisos, tarjeta, transcripción y botones.

const estado = document.getElementById('estado');
const aviso = document.getElementById('aviso');
const tarjeta = document.getElementById('tarjeta');
const tarjetaTitulo = document.getElementById('tarjeta-titulo');
const tarjetaDetalle = document.getElementById('tarjeta-detalle');
const transcripcion = document.getElementById('transcripcion');
const botonHablar = document.getElementById('hablar');
const botonColgar = document.getElementById('colgar');
const botonSubtitulos = document.getElementById('subtitulos');

export function mostrarEstado(texto) {
  estado.textContent = texto;
}

export function mostrarAviso(texto) {
  aviso.textContent = texto;
  aviso.hidden = false;
}

export function limpiarAviso() {
  aviso.hidden = true;
  aviso.textContent = '';
}

// Se usa textContent (no innerHTML) para que ningún texto pueda inyectar HTML en la página.
export function mostrarTarjeta(titulo, detalle) {
  tarjetaTitulo.textContent = titulo;
  tarjetaDetalle.textContent = detalle;
  tarjeta.hidden = true;           // ocultar y volver a mostrar reinicia la animación de entrada
  void tarjeta.offsetWidth;
  tarjeta.hidden = false;
}

export function ocultarTarjeta() {
  tarjeta.hidden = true;
}

export function agregarMensaje(rol, texto) {
  if (!texto) return;
  const linea = document.createElement('li');
  linea.className = rol === 'user' ? 'de-usuario' : 'de-lumi';
  const quien = document.createElement('span');
  quien.className = 'quien';
  quien.textContent = rol === 'user' ? 'Tú:' : 'Lumi:';
  linea.append(quien, texto);
  transcripcion.append(linea);
  transcripcion.scrollTop = transcripcion.scrollHeight;
}

export function limpiarTranscripcion() {
  transcripcion.replaceChildren();
}

// Tres estados de los botones: listo para llamar, conectando y en llamada.
export function setBotones(fase) {
  document.body.classList.toggle('en-llamada', fase === 'conectado'); // enciende el punto "en vivo"
  botonHablar.disabled = fase !== 'listo';
  botonColgar.disabled = fase !== 'conectado';
  botonHablar.textContent = fase === 'conectando' ? 'Conectando…' : 'Hablar con Lumi';
}

export function alHablar(funcion) {
  botonHablar.addEventListener('click', funcion);
}

export function alColgar(funcion) {
  botonColgar.addEventListener('click', funcion);
}

// Bonus de accesibilidad: subtítulos grandes. La preferencia se recuerda en este navegador.
export function iniciarSubtitulos() {
  let activos = false;
  try { activos = localStorage.getItem('lumi-subtitulos') === 'si'; } catch { /* sin almacenamiento */ }
  aplicarSubtitulos(activos);
  botonSubtitulos.addEventListener('click', () => {
    activos = !activos;
    aplicarSubtitulos(activos);
    try { localStorage.setItem('lumi-subtitulos', activos ? 'si' : 'no'); } catch { /* sin almacenamiento */ }
  });
}

function aplicarSubtitulos(activos) {
  document.body.classList.toggle('subtitulos-grandes', activos);
  botonSubtitulos.setAttribute('aria-pressed', String(activos));
}
