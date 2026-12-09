// Gera icon.png (512x512): balão de conversa branco com três pontos sobre fundo azul-índigo.
// Uso: node scripts/gerar-icone.mjs   (só escreve ../icon.png; não depende de nada além do Node)
import { deflateSync } from 'node:zlib';
import { writeFileSync } from 'node:fs';

const N = 512;
const S = 3; // amostras por eixo, para suavizar as bordas
const dentroCaixa = (x, y, x0, y0, x1, y1, r) => {
  const cx = Math.min(Math.max(x, x0 + r), x1 - r);
  const cy = Math.min(Math.max(y, y0 + r), y1 - r);
  return (x - cx) ** 2 + (y - cy) ** 2 <= r * r;
};
const dentroTriangulo = (x, y, [ax, ay], [bx, by], [cx, cy]) => {
  const d = (px, py, qx, qy, rx, ry) => (px - rx) * (qy - ry) - (qx - rx) * (py - ry);
  const d1 = d(x, y, ax, ay, bx, by), d2 = d(x, y, bx, by, cx, cy), d3 = d(x, y, cx, cy, ax, ay);
  return !((d1 < 0 || d2 < 0 || d3 < 0) && (d1 > 0 || d2 > 0 || d3 > 0));
};
const FUNDO = [61, 74, 161], BRANCO = [255, 255, 255];
const cor = (x, y) => {
  if (!dentroCaixa(x, y, 0, 0, N, N, 112)) return null; // fora do ícone: transparente
  const balao = dentroCaixa(x, y, 96, 120, 416, 330, 70) || dentroTriangulo(x, y, [150, 320], [150, 410], [250, 325]);
  const ponto = [196, 256, 316].some((px) => (x - px) ** 2 + (y - 225) ** 2 <= 24 ** 2);
  return balao && !ponto ? BRANCO : FUNDO;
};

const linhas = [];
for (let y = 0; y < N; y++) {
  const linha = Buffer.alloc(1 + N * 4);
  for (let x = 0; x < N; x++) {
    let r = 0, g = 0, b = 0, a = 0;
    for (let i = 0; i < S; i++) for (let j = 0; j < S; j++) {
      const c = cor(x + (i + 0.5) / S, y + (j + 0.5) / S);
      if (c) { r += c[0]; g += c[1]; b += c[2]; a++; }
    }
    const o = 1 + x * 4;
    if (a) [linha[o], linha[o + 1], linha[o + 2]] = [r / a, g / a, b / a].map(Math.round);
    linha[o + 3] = Math.round((255 * a) / (S * S));
  }
  linhas.push(linha);
}

const crcTabela = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc = (buf) => {
  let c = 0xffffffff;
  for (const b of buf) c = crcTabela[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};
const bloco = (tipo, dados) => {
  const t = Buffer.concat([Buffer.from(tipo), dados]);
  const tam = Buffer.alloc(4); tam.writeUInt32BE(dados.length);
  const sum = Buffer.alloc(4); sum.writeUInt32BE(crc(t));
  return Buffer.concat([tam, t, sum]);
};
const cab = Buffer.alloc(13);
cab.writeUInt32BE(N, 0); cab.writeUInt32BE(N, 4); cab[8] = 8; cab[9] = 6; // 8 bits, RGBA
const png = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  bloco('IHDR', cab),
  bloco('IDAT', deflateSync(Buffer.concat(linhas), { level: 9 })),
  bloco('IEND', Buffer.alloc(0)),
]);
writeFileSync(new URL('../icon.png', import.meta.url), png);
console.log(`icon.png: ${png.length} bytes`);
