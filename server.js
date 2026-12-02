const path = require('path');
const express = require('express');
const app = express();
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));
const API_KEY = process.env.API_KEY;
const ELEVENLABS_API_KEY = process.env.ELEVENLABS_API_KEY;
const ELEVENLABS_AGENT_ID = process.env.ELEVENLABS_AGENT_ID;


if (!API_KEY) {
    console.error('falta API_KEY en el archivo.env');
    process.exit(1);
}
const CUENTAS = new Map([
  ['104528', { titular: 'Laura Gómez', saldo: 186400, fecha_limite: '2026-12-15', estado: 'al_dia' }],
  ['220871', { titular: 'Andrés Rincón', saldo: 412950, fecha_limite: '2026-10-30', estado: 'vencida' }],
  ['337016', { titular: 'Marta Lucía Ospina', saldo: 0, fecha_limite: null, estado: 'pagada' }],
  ['459903', { titular: 'Carlos Peña', saldo: 98300, fecha_limite: '2026-12-20', estado: 'suspendida' }],
]);

const TIPOS = new Set(['sin_servicio','intermitente']);
const HORAS_POR_ALCANCE = new Map([['hogar',3], ['sector',6]]);

function auth(req,res,next) {
    if (req.get('x-api-key') === API_KEY){
        return next();
    }
    console.log('Peticion rechazada sin clave válida');
    res.status(401).json({error: 'no_autorizado'});
}

app.get('/salud',(req,res) => {res.json({ok : true})});

app.get('/cuentas/:numero',auth, (req,res) => {const numero = req.params.numero;
console.log('consulta de cuentas', numero);

const cuenta = CUENTAS.get(numero);
// Una cuenta que no existe NO es un error del sistema: se responde 200 con encontrada:false.
// Así el agente distingue "verifica tu número" de "el sistema no responde" (que sí es una falla).
if (!cuenta){
    return res.json({ encontrada: false, cuenta: numero, mensaje: 'No existe una cuenta con ese número' });
}
    res.json({ encontrada: true, cuenta: numero, ...cuenta });
});

app.post('/fallas', auth, (req, res) => {
  const { cuenta, tipo, alcance, descripcion } = req.body ?? {};
  const numero = String(cuenta ?? '');

  const datosValidos =
    /^\d{6}$/.test(numero) &&
    TIPOS.has(tipo) &&
    HORAS_POR_ALCANCE.has(alcance) &&
    typeof descripcion === 'string' &&
    descripcion.trim() !== '';

  if (!datosValidos) {
    console.log('Falla rechazada por datos inválidos');
    return res.status(400).json({ error: 'datos_invalidos' });
  }

  if (!CUENTAS.has(numero)) {
    return res.status(404).json({ error: 'cuenta_no_encontrada' });
  }

  const radicado = 'RF-2026-' + String(Math.floor(Math.random() * 100000)).padStart(5, '0');
  const tiempo_estimado_horas = HORAS_POR_ALCANCE.get(alcance);

  console.log('Falla registrada', radicado);
  res.status(201).json({ radicado, tiempo_estimado_horas });
});

let sesionesEstaHora = 0;
setInterval(() => {
  sesionesEstaHora = 0;
}, 60 * 60 * 1000);

app.get('/api/signed-url', async (req, res) => {
  if (!ELEVENLABS_API_KEY || !ELEVENLABS_AGENT_ID) {
    return res.status(503).json({ error: 'agente_no_configurado' });
  }

  sesionesEstaHora = sesionesEstaHora + 1;
  if (sesionesEstaHora > 20) {
    return res.status(429).json({ error: 'limite_de_sesiones' });
  }

  try {
    const url = 'https://api.elevenlabs.io/v1/convai/conversation/get-signed-url?agent_id=' + ELEVENLABS_AGENT_ID;
    const respuesta = await fetch(url, {
      headers: { 'xi-api-key': ELEVENLABS_API_KEY },
      signal: AbortSignal.timeout(10000),
    });

    if (!respuesta.ok) {
  const detalle = await respuesta.text();
  throw new Error('ElevenLabs respondió ' + respuesta.status + ': ' + detalle);
}

    const datos = await respuesta.json();
    res.json({ signedUrl: datos.signed_url });
  } catch (error) {
    console.error('Error pidiendo el signed URL:', error.message);
    res.status(502).json({ error: 'agente_no_disponible' });
  }
});
const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
    console.log('Servidor listo')
});