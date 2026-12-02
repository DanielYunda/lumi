# Lumi · asistente de voz de Ruta Energía

Prueba técnica ElevenLabs · 2NV — Daniel Rodríguez · **Demo:** https://lumi-elci.onrender.com

<p align="center">
  <img src="docs/lumi-concepto.png" width="48%" alt="Hoja de personaje de Lumi">
  <img src="docs/lumi-3d-saludo.png" width="40%" alt="Lumi en 3D saludando">
</p>

**Cómo está organizado.** Son tres piezas:
- **ElevenLabs Agents** es el cerebro y la voz. Ahí viven el prompt, los procedimientos, el FAQ con RAG ([`agente/`](agente/)), el análisis y las pruebas.
- **Un servidor Express en Render** ([`server.js`](server.js)) tiene la API simulada que usan las herramientas del agente (consultar la cuenta y registrar una falla), protegida con un encabezado secreto. También entrega un *signed URL* temporal, así que la API key nunca llega al navegador.
- **La página** ([`public/`](public/)) es el cuerpo. `app.js` abre la llamada y reparte los eventos de ElevenLabs; `lipsync.js` decide la forma de la boca con las letras que llegan con su tiempo exacto; `lumi.js` anima el avatar 3D (Three.js), que se genera con un script de Blender ([`blender/`](blender/)).

Para correrlo: `npm install`, copia `.env.example` como `.env` y llénalo, y luego `npm run dev`. `npm test` corre las pruebas del lipsync.

**Lo que hice yo.**
- Escribí el servidor desde cero (rutas, autenticación, signed URL y límite de sesiones), lo probé y lo publiqué en GitHub y Render.
- Creé y configuré el agente en ElevenLabs: prompt, voz, seguridad, herramientas webhook y de cliente, procedimientos, FAQ, criterios de análisis y pruebas.
- Diseñé a Lumi con ChatGPT: la hoja de personaje de referencia y los cambios de diseño.
- Probé todo con voz y dirigí las iteraciones: detecté cuándo la boca fallaba («la», la P, «cinco»), el temblor del avatar y la voz entrecortada; elegí el avatar 3D sobre la primera versión 2D y el estilo de la boca, y pedí los gestos y la expresión corporal.

**Lo que hizo la IA.** Claude (Anthropic), en Claude Code:
- Me guió paso a paso mientras yo escribía el servidor y configuraba el agente, explicándome cada concepto, y me ayudó a pulir el prompt y el FAQ.
- En la parte de la página escribió el código: la página, el motor de lipsync, el avatar 3D con sus gestos, el script de Blender y las pruebas. En cada decisión me explicó por qué y qué alternativa descartó.
- Diagnosticó los problemas que encontré con mediciones (rendimiento, audio, movimiento) antes de corregirlos.
- Redactó este README.

**ChatGPT** generó, a partir de mis indicaciones, la hoja de personaje de referencia y los cambios de diseño.

