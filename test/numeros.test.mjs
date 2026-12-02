// Pruebas de public/js/numeros.js: los números que Lumi dice con palabras se muestran en cifras en el chat.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { numerosEnCifras as c } from '../public/js/numeros.js';

test('Número de cuenta dígito por dígito', () => {
  assert.equal(c('El número es uno, cero, cuatro, cinco, dos, ocho. ¿Es correcto?'), 'El número es 104528. ¿Es correcto?');
});

test('Dinero en palabras', () => {
  assert.equal(c('Tu saldo es de ciento ochenta y seis mil cuatrocientos pesos.'), 'Tu saldo es de $186.400.');
  assert.equal(c('Debes cuatrocientos doce mil novecientos cincuenta pesos'), 'Debes $412.950');
});

test('Radicado', () => {
  assert.equal(c('Tu radicado es R F guion dos mil veintiséis guion uno uno tres ocho seis y'),
    'Tu radicado es RF-2026-11386 y');
});

test('Fechas y cantidades', () => {
  assert.equal(c('La fecha límite es el quince de diciembre.'), 'La fecha límite es el 15 de diciembre.');
  assert.equal(c('El tiempo estimado es de tres horas.'), 'El tiempo estimado es de 3 horas.');
});

test('Teléfono de atención y horario', () => {
  assert.equal(c('marcar la línea seiscientos uno, quinientos cincuenta y cinco, cero uno, dos tres, de lunes a sábado de siete de la mañana a siete de la noche.'),
    'marcar la línea 601, 555, 0123, de lunes a sábado de 7 de la mañana a 7 de la noche.');
});

test('Los artículos no se tocan', () => {
  assert.equal(c('Registré una falla y un reporte.'), 'Registré una falla y un reporte.');
  assert.equal(c('Hola, soy Lumi, ¿cómo puedo ayudarte?'), 'Hola, soy Lumi, ¿cómo puedo ayudarte?');
});
