// numeros.js · pasa a cifras los números que Lumi dice con palabras, solo para mostrarlos en el chat.
// La voz necesita palabras ("uno, cero, cuatro…") para leer bien; quien lee el chat prefiere cifras.
//   "uno, cero, cuatro, cinco, dos, ocho"           → "104528"
//   "ciento ochenta y seis mil cuatrocientos pesos" → "$186.400"  (con "pesos" delante como "$")
//   "R F guion dos mil veintiséis guion uno uno…"    → "RF-2026-11…"
//   "el quince de diciembre"                         → "el 15 de diciembre"

const DIGITOS = { cero: 0, uno: 1, dos: 2, tres: 3, cuatro: 4, cinco: 5, seis: 6, siete: 7, ocho: 8, nueve: 9 };
const VALORES = {
  ...DIGITOS, un: 1, una: 1, diez: 10, once: 11, doce: 12, trece: 13, catorce: 14, quince: 15,
  dieciseis: 16, diecisiete: 17, dieciocho: 18, diecinueve: 19, veinte: 20, veintiun: 21, veintiuno: 21,
  veintiuna: 21, veintidos: 22, veintitres: 23, veinticuatro: 24, veinticinco: 25, veintiseis: 26,
  veintisiete: 27, veintiocho: 28, veintinueve: 29, treinta: 30, cuarenta: 40, cincuenta: 50, sesenta: 60,
  setenta: 70, ochenta: 80, noventa: 90, cien: 100, ciento: 100, doscientos: 200, doscientas: 200,
  trescientos: 300, trescientas: 300, cuatrocientos: 400, cuatrocientas: 400, quinientos: 500, quinientas: 500,
  seiscientos: 600, seiscientas: 600, setecientos: 700, setecientas: 700, ochocientos: 800, ochocientas: 800,
  novecientos: 900, novecientas: 900,
};
const MULTIPLICADORES = { mil: 1000, millon: 1e6, millones: 1e6 };

const sinTildes = (p) => p.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
const esNumero = (p) => sinTildes(p) in VALORES || sinTildes(p) in MULTIPLICADORES;

// Suma las palabras de un número compuesto: "ciento ochenta y seis mil cuatrocientos" → 186400.
function valorDe(palabras) {
  let total = 0;
  let actual = 0;
  for (const palabra of palabras) {
    const p = sinTildes(palabra);
    if (p in MULTIPLICADORES) {
      total += (actual || 1) * MULTIPLICADORES[p];
      actual = 0;
    } else {
      actual += VALORES[p];
    }
  }
  return total + actual;
}

// Desde 10.000 se usa punto de miles, como en Colombia; los años (2026) y números cortos van sin él.
const conMiles = (n) => (n >= 10000 ? n.toLocaleString('es-CO') : String(n));

const esDigito = (p) => sinTildes(p ?? '') in DIGITOS;

export function numerosEnCifras(texto) {
  if (!texto) return texto;
  // Separa en palabras y lo que hay entre ellas (espacios, comas, puntos…).
  const partes = texto.split(/([A-Za-zÁÉÍÓÚÜÑáéíóúüñ]+)/);
  const salida = [];
  let i = 0;
  while (i < partes.length) {
    const palabra = partes[i];
    if (!esNumero(palabra)) {
      salida.push(palabra);
      i++;
      continue;
    }
    // 1. Un número compuesto: palabras-número seguidas, separadas solo por espacios o "y"
    //    ("ciento ochenta y seis mil"). Una coma lo termina: "seiscientos uno, quinientos…" son dos.
    const grupo = [palabra];
    let j = i + 1;
    while (j + 1 < partes.length && /^\s+$/.test(partes[j])
      && (esNumero(partes[j + 1]) || (partes[j + 1] === 'y' && esNumero(partes[j + 3] ?? '')))) {
      grupo.push(partes[j + 1]);
      j += 2;
    }
    // 2. Si son dígitos sueltos ("uno, cero, cuatro", "cero uno, dos tres"), se leen dígito por dígito
    //    y siguen aunque haya comas en medio.
    if (grupo.every(esDigito)) {
      while (j + 1 < partes.length && /^[\s,]+$/.test(partes[j]) && esDigito(partes[j + 1])) {
        grupo.push(partes[j + 1]);
        j += 2;
      }
    }
    // "un", "una" o "uno" sueltos son artículos ("una falla"), no números.
    if (grupo.length === 1 && ['un', 'una', 'uno'].includes(sinTildes(palabra))) {
      salida.push(palabra);
      i++;
      continue;
    }
    salida.push(grupo.every(esDigito)
      ? grupo.map((p) => DIGITOS[sinTildes(p)]).join('')
      : conMiles(valorDe(grupo.filter((p) => p !== 'y'))));
    i = j;
  }
  return salida.join('')
    .replace(/\b([A-ZÑ])((?: [A-ZÑ])+)\b/g, (m) => m.replace(/ /g, '')) // "R F" → "RF"
    .replace(/(\w) guion (\w)/g, '$1-$2')                                // "RF guion 2026" → "RF-2026"
    .replace(/\b(\d{1,3}(?:\.\d{3})+|\d+) pesos\b/g, '$$$1');           // "186.400 pesos" → "$186.400"
}
