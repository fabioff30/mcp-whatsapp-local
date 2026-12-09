// Gera mcp-whatsapp-local-<versao>.mcpb (extensão do Claude Desktop) na raiz do projeto.
// Uso: node scripts/empacotar-mcpb.mjs
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const raiz = fileURLToPath(new URL('..', import.meta.url));
const build = join(raiz, 'build', 'mcpb');
const { version } = JSON.parse(readFileSync(join(raiz, 'package.json'), 'utf8'));
const saida = join(raiz, `mcp-whatsapp-local-${version}.mcpb`);
const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
const npx = process.platform === 'win32' ? 'npx.cmd' : 'npx';
const executar = (cmd, args, cwd) => execFileSync(cmd, args, { cwd, stdio: 'inherit', shell: process.platform === 'win32' });

executar(npm, ['run', 'build'], raiz);

rmSync(build, { recursive: true, force: true });
mkdirSync(build, { recursive: true });
for (const item of ['dist', 'manifest.json', 'icon.png', 'package.json', 'package-lock.json', 'LICENSE', 'README.md']) {
  if (existsSync(join(raiz, item))) cpSync(join(raiz, item), join(build, item), { recursive: true });
}

executar(npm, ['ci', '--omit=dev', '--ignore-scripts', '--no-audit', '--no-fund'], build);

// Poda (decisão da Task 2: runtime WASM). Os binários nativos não são usados e pesam muito.
rmSync(join(build, 'node_modules', 'onnxruntime-node'), { recursive: true, force: true });
rmSync(join(build, 'node_modules', 'sharp'), { recursive: true, force: true });
// Dependências do sharp (binários por plataforma) e mapas de depuração do onnxruntime-web.
rmSync(join(build, 'node_modules', '@img'), { recursive: true, force: true });
const distOrt = join(build, 'node_modules', 'onnxruntime-web', 'dist');
for (const f of readdirSync(distOrt)) if (f.endsWith('.map')) rmSync(join(distOrt, f));
// O transformers.js importa "sharp" ao carregar (mesmo sem processar imagens). O substituto só existe
// para essa importação funcionar e falha com mensagem clara se alguém tentar processar imagem.
const stub = join(build, 'node_modules', 'sharp');
mkdirSync(stub, { recursive: true });
writeFileSync(
  join(stub, 'package.json'),
  JSON.stringify({ name: 'sharp', version: '0.0.0-stub', main: 'index.js', license: 'MIT' }, null, 2) + '\n',
);
writeFileSync(
  join(stub, 'index.js'),
  "'use strict';\n// Substituto mínimo: esta extensão não processa imagens.\n" +
    'module.exports = function sharp() {\n  throw new Error("Processamento de imagem não é suportado nesta extensão.");\n};\n',
);

rmSync(saida, { force: true });
// Versão fixa: o pacote gerado não pode mudar com uma versão nova da ferramenta.
const MCPB = '@anthropic-ai/mcpb@2.1.2';
executar(npx, ['--yes', MCPB, 'pack', build, saida], raiz);
console.log(`${saida}: ${(statSync(saida).size / 1024 / 1024).toFixed(1)} MB`);
