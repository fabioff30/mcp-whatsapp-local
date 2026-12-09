import { describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { proto } from 'baileys';
import { abrirBanco } from '../../src/armazem/banco.js';
import { usarSessaoSqlite } from '../../src/whatsapp/sessao.js';

describe('sessão do Baileys no SQLite', () => {
  it('creds novos quando a tabela está vazia e pareado() false', () => {
    const s = usarSessaoSqlite(abrirBanco(':memory:'));
    expect(s.state.creds.noiseKey.private).toBeInstanceOf(Uint8Array);
    expect(s.pareado()).toBe(false);
  });

  it('creds sobrevivem a reabrir o banco', () => {
    const pasta = mkdtempSync(join(tmpdir(), 'sessao-'));
    let db1: ReturnType<typeof abrirBanco> | undefined;
    let db2: ReturnType<typeof abrirBanco> | undefined;
    try {
      const caminho = join(pasta, 'dados.db');
      db1 = abrirBanco(caminho);
      const s1 = usarSessaoSqlite(db1);
      s1.state.creds.me = { id: '5584900000001:1@s.whatsapp.net', name: 'Teste' };
      s1.state.creds.account = { details: Buffer.from('conta') };
      s1.salvarCreds();
      const chave = Buffer.from(s1.state.creds.noiseKey.private);
      db1.close();
      db1 = undefined;

      db2 = abrirBanco(caminho);
      const s2 = usarSessaoSqlite(db2);
      expect(Buffer.isBuffer(s2.state.creds.noiseKey.private)).toBe(true);
      expect(Buffer.from(s2.state.creds.noiseKey.private).equals(chave)).toBe(true);
      expect(s2.state.creds.me?.id).toBe('5584900000001:1@s.whatsapp.net');
      expect(s2.pareado()).toBe(true);
    } finally {
      // Fecha tudo antes de apagar a pasta: no Windows, arquivo aberto não pode ser removido.
      db1?.close();
      db2?.close();
      rmSync(pasta, { recursive: true, force: true });
    }
  });

  it('keys set/get/delete para lid-mapping, device-list, tctoken e message-secret', async () => {
    const { state } = usarSessaoSqlite(abrirBanco(':memory:'));
    const segredo = new Uint8Array([1, 2, 3, 4]);
    await state.keys.set({
      'lid-mapping': { '5584900000001': '123@lid' },
      'device-list': { '5584900000001': ['0', '1'] },
      tctoken: { 'a@lid': { token: Buffer.from('tok'), timestamp: '10' } },
      'message-secret': { 'a/b:c': { secret: segredo, timestampS: 5 } },
    } as any);

    expect(await state.keys.get('lid-mapping', ['5584900000001', 'x'])).toEqual({ '5584900000001': '123@lid' });
    expect(await state.keys.get('device-list', ['5584900000001'])).toEqual({ '5584900000001': ['0', '1'] });
    const tc = (await state.keys.get('tctoken', ['a@lid']))['a@lid'];
    expect(Buffer.isBuffer(tc.token)).toBe(true);
    expect(tc.token.toString()).toBe('tok');
    const ms = (await state.keys.get('message-secret', ['a/b:c']))['a/b:c'];
    expect(Buffer.from(ms.secret).equals(Buffer.from(segredo))).toBe(true);

    await state.keys.set({ 'lid-mapping': { '5584900000001': null }, 'device-list': { '5584900000001': null } } as any);
    expect(await state.keys.get('lid-mapping', ['5584900000001'])).toEqual({});
    expect(await state.keys.get('device-list', ['5584900000001'])).toEqual({});
    expect(Object.keys(await state.keys.get('tctoken', ['a@lid']))).toEqual(['a@lid']);
  });

  it('list e listIds enumeram só o tipo pedido', async () => {
    const { state } = usarSessaoSqlite(abrirBanco(':memory:'));
    await state.keys.set({ 'pre-key': { '1': { private: Buffer.from('a'), public: Buffer.from('b') } }, 'sender-key': { g: Buffer.from('x') }, 'sender-key-memory': { g: { 'a': true } } } as any);
    const ids: string[] = [];
    for await (const id of state.keys.listIds!('sender-key')) ids.push(id);
    expect(ids).toEqual(['g']);
    const pares: string[] = [];
    for await (const [id] of state.keys.list!('pre-key')) pares.push(id);
    expect(pares).toEqual(['1']);
  });

  it('app-state-sync-key volta como AppStateSyncKeyData', async () => {
    const { state } = usarSessaoSqlite(abrirBanco(':memory:'));
    const dado = proto.Message.AppStateSyncKeyData.fromObject({
      keyData: Buffer.from('segredo'), timestamp: 42,
    });
    await state.keys.set({ 'app-state-sync-key': { 'k/1+=': dado } } as any);
    const lido = (await state.keys.get('app-state-sync-key', ['k/1+=']))['k/1+='];
    expect(lido).toBeInstanceOf(proto.Message.AppStateSyncKeyData);
    expect(Buffer.from(lido.keyData!).toString()).toBe('segredo');
  });

  it('apagar limpa tudo e pareado() volta a false', async () => {
    const db = abrirBanco(':memory:');
    const s = usarSessaoSqlite(db);
    s.state.creds.account = { details: Buffer.from('conta') };
    s.salvarCreds();
    await s.state.keys.set({ 'lid-mapping': { a: 'b@lid' } } as any);
    expect(s.pareado()).toBe(true);
    s.apagar();
    expect(s.pareado()).toBe(false);
    expect((db.prepare('SELECT COUNT(*) AS n FROM sessao').get() as any).n).toBe(0);
    expect(await s.state.keys.get('lid-mapping', ['a'])).toEqual({});
    expect(usarSessaoSqlite(db).pareado()).toBe(false);
  });

  it('me sem account (pedido de código sem pair-success) não conta como pareado', () => {
    const db = abrirBanco(':memory:');
    const s = usarSessaoSqlite(db);
    s.state.creds.me = { id: '5584900000001@s.whatsapp.net', name: '~' };
    s.state.creds.registered = true;
    s.salvarCreds();
    expect(s.pareado()).toBe(false);
    expect(usarSessaoSqlite(db).pareado()).toBe(false);
  });

  it('recarregar enxerga o que outra instância gravou ou apagou', () => {
    const db = abrirBanco(':memory:');
    const a = usarSessaoSqlite(db);
    const b = usarSessaoSqlite(db);
    a.state.creds.account = { details: Buffer.from('conta') };
    a.state.creds.nextPreKeyId = 999;
    a.salvarCreds();
    expect(b.pareado()).toBe(false);
    b.recarregar();
    expect(b.pareado()).toBe(true);
    expect(b.state.creds.nextPreKeyId).toBe(999);

    a.apagar();
    b.recarregar();
    expect(b.pareado()).toBe(false);

    // sem linha e sem sessão pareada em memória: mantém as credenciais (não gera chaves de novo)
    const antes = b.state.creds;
    b.recarregar();
    expect(b.state.creds).toBe(antes);
  });
});
