// Pruebas del motor de lipsync (public/js/lipsync.js): el mismo archivo que usa el navegador.
// Se corre con:  npm test
//
// Cada prueba simula una frase: le pasa al motor las letras con tiempos conocidos (como las manda
// ElevenLabs), avanza el reloj cuadro por cuadro y revisa cómo quedó la boca en cada letra.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { crearLipsync } from '../public/js/lipsync.js';

const DURACION = (c) => {
  if (/[0-9]/.test(c)) return 320;
  if (c === ' ') return 40;
  if (/[.,]/.test(c)) return 150;
  return /[aeiouáéíóú]/i.test(c) ? 90 : 65;
};

// Devuelve, por cada letra de la frase, la apertura mínima y máxima de la boca y las formas usadas.
function simular(texto, { hz = 60, volumen = () => 0.25, despues = 400 } = {}) {
  let ahora = 1000;
  const motor = crearLipsync({ reloj: () => ahora });
  const chars = [...texto];
  const inicios = [];
  const duraciones = [];
  let total = 0;
  for (const c of chars) {
    inicios.push(total);
    duraciones.push(DURACION(c));
    total += DURACION(c);
  }
  const conversacion = {
    getOutputVolume: () => volumen(ahora - 1000, total),
    getInputVolume: () => 0,
    getOutputByteFrequencyData: () => new Uint8Array(64),
  };
  motor.recibirAlineacion({ chars, char_start_times_ms: inicios, char_durations_ms: duraciones });

  const muestras = [];
  for (let ms = 0; ms <= total + despues; ms += 1000 / hz) {
    ahora = 1000 + ms;
    const estado = motor.actualizar(conversacion);
    muestras.push({ ms, boca: estado.boca, visema: estado.visema });
  }
  const porLetra = chars.map((c, i) => {
    const enLetra = muestras.filter((m) => m.ms >= inicios[i] && m.ms < inicios[i] + duraciones[i]);
    return {
      c,
      min: Math.min(...enLetra.map((m) => m.boca)),
      max: Math.max(...enLetra.map((m) => m.boca)),
      visemas: new Set(enLetra.map((m) => m.visema)),
    };
  });
  return { muestras, porLetra, total };
}

test('M, B y P cierran los labios del todo', () => {
  const { porLetra } = simular('papá me bebe');
  for (const letra of porLetra.filter((l) => 'pmb'.includes(l.c))) {
    assert.ok(letra.min < 0.05, `«${letra.c}» debería cerrar y quedó en ${letra.min.toFixed(2)}`);
  }
});

test('En «la» la L no cierra la boca y lleva la lengua arriba', () => {
  const { porLetra } = simular('hola, la luz');
  const l = porLetra[6]; // la L de «la»
  assert.equal(l.c, 'l');
  assert.ok(l.max > 0.5, `la L abrió solo ${l.max.toFixed(2)}`);
  assert.ok(l.visemas.has('l'));
});

test('En «cinco» la C y la I son planas (dientes juntos)', () => {
  const { porLetra } = simular('cinco');
  assert.ok(porLetra[0].visemas.has('i'), 'la C de «ci» debería ser plana');
  assert.ok(porLetra[1].visemas.has('i'), 'la I debería ser plana');
  assert.ok(porLetra[4].visemas.has('o'), 'la O final debería ser redonda');
});

test('Un dígito se lee como su palabra: «5» se ve como «cinco»', () => {
  const { porLetra } = simular('5');
  assert.ok(porLetra[0].visemas.has('i') && porLetra[0].visemas.has('o'));
});

test('La U de «que» no suena y no redondea la boca', () => {
  const { porLetra } = simular('que');
  assert.ok(!porLetra[1].visemas.has('u'), 'la U de «que» no debería verse redonda');
});

test('LL y CH se ven con los dientes juntos', () => {
  const { porLetra } = simular('llama mucho');
  assert.ok(porLetra[0].visemas.has('i') && porLetra[1].visemas.has('i'), 'LL');
  assert.ok(porLetra[8].visemas.has('i'), 'CH');
});

test('Si no hay voz, la boca queda cerrada', () => {
  const { muestras } = simular('hola', { volumen: () => 0 });
  assert.ok(muestras.every((m) => m.boca === 0));
});

test('Al terminar la frase la boca se cierra rápido (no aletea con el volumen que baja)', () => {
  // El volumen del SDK baja despacio después de la voz, como pasa en la página real.
  const volumen = (ms, total) => (ms < total ? 0.25 : 0.25 * Math.exp(-(ms - total) / 150));
  const { muestras, total } = simular('hola', { volumen });
  const despues = muestras.find((m) => m.ms >= total + 150);
  assert.ok(despues.boca < 0.1, `150 ms después de la frase la boca sigue en ${despues.boca.toFixed(2)}`);
});

test('La boca se ve igual en una pantalla de 60 Hz y en una de 144 Hz', () => {
  const a = simular('hola, la cuenta está al día', { hz: 60 }).porLetra;
  const b = simular('hola, la cuenta está al día', { hz: 144 }).porLetra;
  for (let i = 0; i < a.length; i++) {
    assert.ok(Math.abs(a[i].max - b[i].max) < 0.1, `«${a[i].c}»: 60 Hz ${a[i].max.toFixed(2)} vs 144 Hz ${b[i].max.toFixed(2)}`);
  }
});
