// boca.js · el dibujo de la boca de Lumi: trazados con dientes y lengua, en estilo plano.
// js/lumi.js los pinta en una textura pegada a la cara del modelo 3D.
// Todo está en un plano de 300 × 480 (las medidas de la hoja de personaje); la boca está en (150, 182).

import { VISEMAS } from './lipsync.js';

// Cada forma de la boca que habla, inspirada en la tabla clásica de bocas de animación:
//   ancho      mitad del ancho de la boca
//   arriba     cuánto sube el labio de arriba sobre las comisuras
//   abajo      cuánto baja el labio de abajo
//   sonrisa    cuánto suben las comisuras
//   redondez   0.5 = forma de sonrisa, 1 = óvalo
//   dArriba    alto de los dientes de arriba · dAbajo: los de abajo
//   lengua     alto de la lengua · lenguaArriba: 0 = abajo, 1 = tocando los dientes de arriba (L)
export const FORMAS = {
  m: { ancho: 12, arriba: 0, abajo: 0, sonrisa: 2.5, redondez: 0.5, dArriba: 0, dAbajo: 0, lengua: 0, lenguaArriba: 0 },
  a: { ancho: 15, arriba: 6, abajo: 15, sonrisa: 3, redondez: 0.6, dArriba: 4.2, dAbajo: 2.6, lengua: 5.5, lenguaArriba: 0 },
  e: { ancho: 16, arriba: 4.5, abajo: 9.5, sonrisa: 3.5, redondez: 0.55, dArriba: 4, dAbajo: 3, lengua: 3.5, lenguaArriba: 0 },
  i: { ancho: 16.5, arriba: 3, abajo: 4.5, sonrisa: 3, redondez: 0.5, dArriba: 3.8, dAbajo: 3.6, lengua: 0, lenguaArriba: 0 },
  o: { ancho: 9.5, arriba: 8.5, abajo: 12.5, sonrisa: 0, redondez: 0.95, dArriba: 3.2, dAbajo: 0, lengua: 4.5, lenguaArriba: 0 },
  u: { ancho: 6.5, arriba: 5.5, abajo: 6.5, sonrisa: -0.5, redondez: 0.95, dArriba: 2.2, dAbajo: 1.8, lengua: 0, lenguaArriba: 0 },
  f: { ancho: 14, arriba: 3.5, abajo: 1.5, sonrisa: 2, redondez: 0.5, dArriba: 3.8, dAbajo: 0, lengua: 0, lenguaArriba: 0 },
  l: { ancho: 14, arriba: 5.5, abajo: 11, sonrisa: 3, redondez: 0.6, dArriba: 3.6, dAbajo: 1.6, lengua: 5, lenguaArriba: 0.9 },
  r: { ancho: 12.5, arriba: 3.5, abajo: 6.5, sonrisa: 1.5, redondez: 0.7, dArriba: 3.2, dAbajo: 3, lengua: 3, lenguaArriba: 0.3 },
};
const PARAMETROS = Object.keys(FORMAS.m);

export const CENTRO_X = 150; // centro de la boca en el dibujo
export const BASE_Y = 182;   // altura de las comisuras cuando no sonríe
export const GROSOR_BORDE = 2.6;

export const COLORES = {
  interior: '#2b0f3a', // interior de la boca y su borde
  dientes: '#f7f9ff',
  lengua: '#ff7aa8',
  trazo: '#183057',    // bocas de expresión que son una línea
};

// Las bocas de cada expresión (cuando Lumi no habla).
export const BOCAS_EXPRESION = {
  neutral: [{ trazo: 'M140 182 Q150 188 160 182' }],
  feliz: [{ relleno: 'M134 178 Q150 202 166 178 Q150 184 134 178 Z' }, { lengua: [150, 191, 7, 3.5] }],
  preocupada: [{ trazo: 'M139 189 Q150 179 161 189' }],
  sorprendida: [{ elipse: [150, 185, 7.5, 9.5] }, { lengua: [150, 190, 4, 2.5] }],
  firme: [{ trazo: 'M141 185 L159 185' }],
};

// Mezcla las formas según cuánto hay de cada una (estado.mezcla) y devuelve los trazados de la boca.
export function trazarBoca(estado) {
  const p = {};
  for (const clave of PARAMETROS) {
    p[clave] = 0;
    for (const v of VISEMAS) p[clave] += estado.mezcla[v] * FORMAS[v][clave];
  }
  const abre = estado.boca; // 0 = cerrada · 1 = la forma completa
  const w = p.ancho;
  const k = w * p.redondez;
  const yComisura = BASE_Y - p.sonrisa;
  const yArriba = BASE_Y - p.arriba * abre; // centro del labio de arriba
  const yAbajo = BASE_Y + p.abajo * abre;   // centro del labio de abajo
  // Puntos de control de las curvas para que su centro pase justo por yArriba y yAbajo.
  const cArriba = (yArriba * 8 - yComisura * 2) / 6;
  const cAbajo = (yAbajo * 8 - yComisura * 2) / 6;
  const x1 = CENTRO_X - w;
  const x2 = CENTRO_X + w;
  const n = (valor) => valor.toFixed(2);

  const curvaArriba = `C${n(CENTRO_X - k)} ${n(cArriba)} ${n(CENTRO_X + k)} ${n(cArriba)} ${n(x2)} ${n(yComisura)}`;
  const contorno = `M${n(x1)} ${n(yComisura)} ${curvaArriba} `
    + `C${n(CENTRO_X + k)} ${n(cAbajo)} ${n(CENTRO_X - k)} ${n(cAbajo)} ${n(x1)} ${n(yComisura)}Z`;

  // Dientes: una franja que sigue la curva de cada labio. Se recortan con el contorno.
  const da = p.dArriba;
  const dientesArriba = `M${n(x1)} ${n(yComisura)} ${curvaArriba} L${n(x2)} ${n(yComisura + da)} `
    + `C${n(CENTRO_X + k)} ${n(cArriba + da)} ${n(CENTRO_X - k)} ${n(cArriba + da)} ${n(x1)} ${n(yComisura + da)}Z`;
  const db = p.dAbajo;
  const dientesAbajo = `M${n(x2)} ${n(yComisura)} C${n(CENTRO_X + k)} ${n(cAbajo)} ${n(CENTRO_X - k)} ${n(cAbajo)} `
    + `${n(x1)} ${n(yComisura)} L${n(x1)} ${n(yComisura - db)} `
    + `C${n(CENTRO_X - k)} ${n(cAbajo - db)} ${n(CENTRO_X + k)} ${n(cAbajo - db)} ${n(x2)} ${n(yComisura - db)}Z`;

  // Lengua: abajo, o arriba tocando los dientes (en la L).
  const ry = p.lengua * Math.min(1, abre);
  const yLenguaAbajo = yAbajo - ry * 0.35;
  const yLenguaArriba = yArriba + da + ry * 0.7;
  const lengua = ry > 0.3
    ? { cx: CENTRO_X, cy: yLenguaAbajo + (yLenguaArriba - yLenguaAbajo) * p.lenguaArriba, rx: w * 0.55, ry }
    : { cx: CENTRO_X, cy: BASE_Y, rx: 0, ry: 0 };

  return { contorno, dientesArriba, dientesAbajo, lengua };
}
