import { EventEmitter } from 'node:events';
import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { deWAMessage, ligarSincronizador, paraSegundos } from '../../src/whatsapp/sincronizador.js';
import { armazemSemeado } from '../ajuda/armazem.js';
import { linha } from '../ajuda/linhas.js';

const fixture = (nome: string) => JSON.parse(readFileSync(new URL(`../fixtures/eventos/${nome}.json`, import.meta.url), 'utf8'));
const historico = () => fixture('historico');
const LID = '111111111111111@lid';
const PN = '5584900000001@s.whatsapp.net';
const AGORA = 1_800_000_000_000;

function montar(semente = {}) {
  const ev = new EventEmitter();
  const a = armazemSemeado(semente);
  const progresso: number[] = [];
  const desligar = ligarSincronizador(ev as any, a, (p) => progresso.push(p), () => AGORA);
  return { ev, a, progresso, desligar };
}
const conversa = (a: ReturnType<typeof armazemSemeado>, jid: string) => a.conversas().find((c) => c.jid === jid)!;
const msg = (a: ReturnType<typeof armazemSemeado>, id: string, jid = LID) => a.mensagem(id, jid)!;
const nova = (id: string, extra: Record<string, any> = {}) => ({
  key: { id, fromMe: false, remoteJid: PN },
  pushName: 'Fulano',
  message: { conversation: 'olá' },
  messageTimestamp: 1796160000,
  ...extra,
});

describe('deWAMessage', () => {
  it('converte uma mensagem comum, com jid alternativo', () => {
    const r = deWAMessage(historico().messages.find((m: any) => m.key.id === 'M10'))!;
    expect(r).toMatchObject({ jid: LID, id: 'M10', deMim: false, pushName: 'Contato A', ts: 1796157931, tipo: 'texto', jidAlt: PN });
    expect(r.participante).toBeNull();
  });

  it('usa participantAlt quando não há remoteJidAlt', () => {
    const r = deWAMessage({
      key: { id: 'G', remoteJid: '1@g.us', participant: '3@lid', participantAlt: '5584900000009@s.whatsapp.net' },
      message: { conversation: 'x' }, messageTimestamp: 1,
    } as any)!;
    expect(r.jidAlt).toBe('5584900000009@s.whatsapp.net');
    expect(r.participante).toBe('3@lid');
  });

  it('devolve null para status, sem id/jid e para protocolMessage', () => {
    expect(deWAMessage(nova('S', { key: { id: 'S', remoteJid: 'status@broadcast' } }) as any)).toBeNull();
    expect(deWAMessage(nova('S', { key: { remoteJid: PN } }) as any)).toBeNull();
    expect(deWAMessage(nova('S', { key: { id: 'S' } }) as any)).toBeNull();
    expect(deWAMessage(fixture('edicao'))).toBeNull();
    expect(deWAMessage(fixture('revogacao'))).toBeNull();
    const dentroDeEfemera = nova('E', { message: { ephemeralMessage: { message: { protocolMessage: { type: 0, key: { id: 'X' } } } } } });
    expect(deWAMessage(dentroDeEfemera as any)).toBeNull();
  });

  it('normaliza o timestamp (Long, string ou número) para segundos', () => {
    expect(paraSegundos(1796157931)).toBe(1796157931);
    expect(paraSegundos('1796157931')).toBe(1796157931);
    expect(paraSegundos({ low: 1796157931, high: 0, unsigned: true })).toBe(1796157931);
    expect(paraSegundos({ low: -1, high: 1, unsigned: false })).toBe(2 ** 33 - 1);
    expect(deWAMessage(nova('L', { messageTimestamp: { low: 1796157931, high: 0, unsigned: true } }) as any)!.ts).toBe(1796157931);
  });
});

describe('Sincronizador', () => {
  it('history.set grava conversas, contatos e mensagens e reporta progresso', () => {
    const { ev, a, progresso } = montar();
    ev.emit('messaging-history.set', { ...historico(), progress: 42 });
    const cs = a.conversas();
    expect(cs).toHaveLength(6);
    expect(conversa(a, LID)).toMatchObject({ jidAlt: PN, nome: 'Contato A', naoLidas: 2, ultimaTs: 1796157931, grupo: false });
    expect(conversa(a, LID).ultima?.id).toBe('M10');
    expect(conversa(a, '120363000000000001@g.us')).toMatchObject({ nome: 'Grupo Projetos', naoLidas: 5, grupo: true });
    expect(a.contatos().find((c) => c.jid === LID)).toMatchObject({ nome: 'Contato A', pushName: 'Contato A', jidAlt: PN });
    expect(a.mensagens({ jid: LID, pagina: 1, limite: 50 }).total).toBe(9);
    expect(progresso).toEqual([42]);
    expect(a.lerEstado('sync_progresso')).toBe('42');
    expect(a.lerEstado('ultima_sincronizacao')).toBe(String(AGORA));
  });

  it('upsert notify de outro soma não lida; minha zera', () => {
    const { ev, a } = montar();
    ev.emit('messaging-history.set', historico());
    ev.emit('messages.upsert', { type: 'notify', messages: [nova('N1', { key: { id: 'N1', fromMe: false, remoteJid: LID, remoteJidAlt: PN } })] });
    expect(conversa(a, LID).naoLidas).toBe(3);
    expect(conversa(a, LID).ultimaTs).toBe(1796160000);
    ev.emit('messages.upsert', { type: 'notify', messages: [nova('N2', { key: { id: 'N2', fromMe: true, remoteJid: LID } })] });
    expect(conversa(a, LID).naoLidas).toBe(0);
  });

  it('conversa nova entra no armazém antes de contar a não lida', () => {
    const { ev, a } = montar();
    ev.emit('messages.upsert', { type: 'notify', messages: [nova('N1')] });
    expect(conversa(a, PN).naoLidas).toBe(1);
  });

  it('append de outro não soma; mensagem repetida não soma duas vezes', () => {
    const { ev, a } = montar();
    ev.emit('messages.upsert', { type: 'append', messages: [nova('N1')] });
    expect(conversa(a, PN).naoLidas).toBe(0);
    ev.emit('messages.upsert', { type: 'notify', messages: [nova('N2')] });
    ev.emit('messages.upsert', { type: 'notify', messages: [nova('N2')] });
    expect(conversa(a, PN).naoLidas).toBe(1);
  });

  it('chats.update: zero é absoluto; contagem positiva (incremento do Baileys) não soma de novo', () => {
    const { ev, a } = montar();
    ev.emit('messaging-history.set', historico());
    ev.emit('chats.update', [{ id: LID, unreadCount: 1, conversationTimestamp: 1796157999 }]);
    expect(conversa(a, LID)).toMatchObject({ naoLidas: 2, ultimaTs: 1796157999 });
    ev.emit('chats.update', [{ id: LID, unreadCount: 0 }]);
    expect(conversa(a, LID).naoLidas).toBe(0);
  });

  it('chats.upsert grava contagem absoluta e chats.delete remove', () => {
    const { ev, a } = montar();
    ev.emit('chats.upsert', [{ id: PN, name: 'Fulano', unreadCount: 4, conversationTimestamp: { low: 1796160000, high: 0, unsigned: false } }]);
    expect(conversa(a, PN)).toMatchObject({ nome: 'Fulano', naoLidas: 4, ultimaTs: 1796160000 });
    ev.emit('chats.delete', [PN]);
    expect(a.conversas()).toHaveLength(0);
  });

  it('contacts.upsert e contacts.update', () => {
    const { ev, a } = montar();
    ev.emit('contacts.upsert', [{ id: LID, name: 'Contato A', phoneNumber: PN }]);
    ev.emit('contacts.update', [{ id: LID, notify: 'Apelido' }]);
    expect(a.contatos().find((c) => c.jid === LID)).toEqual({ jid: LID, jidAlt: PN, nome: 'Contato A', pushName: 'Apelido' });
  });

  it('edição atualiza o texto e a busca', () => {
    const { ev, a } = montar();
    ev.emit('messaging-history.set', historico());
    expect(a.buscar({ termo: 'exemplo.com', gte: 0, lte: 2e9, limite: 5 })).toHaveLength(1);
    ev.emit('messages.upsert', { type: 'notify', messages: [fixture('edicao')] });
    expect(msg(a, 'M04').conteudo).toEqual({ conversation: 'Reunião remarcada para quinta' });
    expect(a.buscar({ termo: 'remarcada', gte: 0, lte: 2e9, limite: 5 }).map((m) => m.id)).toEqual(['M04']);
    expect(a.buscar({ termo: 'exemplo.com', gte: 0, lte: 2e9, limite: 5 })).toHaveLength(0);
    expect(a.mensagem('E01')).toBeNull(); // a mensagem de protocolo não vira linha
  });

  it('edição pelo messages.update (formato que o Baileys emite) também vale', () => {
    const { ev, a } = montar();
    ev.emit('messaging-history.set', historico());
    ev.emit('messages.update', [{
      key: { id: 'M04', fromMe: true, remoteJid: LID },
      update: { message: { editedMessage: { message: { conversation: 'Texto novo' } } } },
    }]);
    expect(msg(a, 'M04').conteudo).toEqual({ conversation: 'Texto novo' });
  });

  it('revogação vira apagada', () => {
    const { ev, a } = montar();
    ev.emit('messaging-history.set', historico());
    ev.emit('messages.upsert', { type: 'notify', messages: [fixture('revogacao')] });
    expect(msg(a, 'M09')).toMatchObject({ tipo: 'apagada', conteudo: null });
    expect(a.buscar({ termo: 'orcamento revisado', gte: 0, lte: 2e9, limite: 5 })).toHaveLength(0);
    expect(a.mensagem('R01')).toBeNull();
  });

  it('revogação pelo messages.update (stub REVOKE) também vale', () => {
    const { ev, a } = montar();
    ev.emit('messaging-history.set', historico());
    ev.emit('messages.update', [{ key: { id: 'M09', remoteJid: LID }, update: { message: null, messageStubType: 1 } }]);
    expect(msg(a, 'M09').tipo).toBe('apagada');
    ev.emit('messages.update', [{ key: { id: 'M10', remoteJid: LID }, update: { status: 3 } }]);
    expect(msg(a, 'M10').tipo).toBe('texto');
  });

  it('status@broadcast é ignorado', () => {
    const { ev, a } = montar();
    ev.emit('messages.upsert', {
      type: 'notify', messages: [nova('S1', { key: { id: 'S1', fromMe: false, remoteJid: 'status@broadcast', participant: PN } })],
    });
    ev.emit('chats.upsert', [{ id: 'status@broadcast', unreadCount: 1 }]);
    expect(a.conversas()).toHaveLength(0);
    expect(a.mensagem('S1')).toBeNull();
    expect(a.lerEstado('ultima_sincronizacao')).toBeNull();
  });

  it('lid-mapping.update liga número e @lid', () => {
    const { ev, a } = montar({ conversas: [{ jid: LID }], contatos: [{ jid: PN }] });
    ev.emit('lid-mapping.update', { lid: LID, pn: PN });
    expect(conversa(a, LID).jidAlt).toBe(PN);
    expect(a.contatos().find((c) => c.jid === PN)!.jidAlt).toBe(LID);
    expect(a.jidPorNumero(PN)).toBe(LID);
  });

  it('history.set com lidPnMappings liga os jids', () => {
    const { ev, a } = montar();
    ev.emit('messaging-history.set', { chats: [{ id: LID, name: 'X' }], contacts: [], messages: [], lidPnMappings: [{ lid: LID, pn: PN }] });
    expect(conversa(a, LID).jidAlt).toBe(PN);
  });

  it('mesma mensagem duas vezes não duplica', () => {
    const { ev, a } = montar();
    const m = historico().messages.find((x: any) => x.key.id === 'M10');
    ev.emit('messages.upsert', { type: 'notify', messages: [m] });
    ev.emit('messages.upsert', { type: 'notify', messages: [m, m] });
    ev.emit('messaging-history.set', historico());
    ev.emit('messaging-history.set', historico());
    expect(a.mensagens({ jid: LID, pagina: 1, limite: 50 }).registros.filter((r) => r.id === 'M10')).toHaveLength(1);
    expect(a.mensagens({ jid: LID, pagina: 1, limite: 50 }).total).toBe(9);
    expect(a.buscar({ termo: 'orcamento aprovado', gte: 0, lte: 2e9, limite: 5 })).toHaveLength(1);
  });

  it('history.set com versão antiga depois da edição não desfaz a edição nem ressuscita apagada', () => {
    const { ev, a } = montar();
    ev.emit('messaging-history.set', historico());
    ev.emit('messages.upsert', { type: 'notify', messages: [fixture('edicao'), fixture('revogacao')] });
    ev.emit('messaging-history.set', historico()); // traz M04 e M09 como eram antes
    expect(msg(a, 'M04').conteudo).toEqual({ conversation: 'Reunião remarcada para quinta' });
    expect(msg(a, 'M09')).toMatchObject({ tipo: 'apagada', conteudo: null });
    expect(a.buscar({ termo: 'exemplo.com', gte: 0, lte: 2e9, limite: 5 })).toHaveLength(0);
    expect(a.buscar({ termo: 'orcamento revisado', gte: 0, lte: 2e9, limite: 5 })).toHaveLength(0);
  });

  it('edição e revogação no mesmo lote do histórico valem mesmo vindo antes da original', () => {
    const { ev, a } = montar();
    const h = historico();
    h.messages.unshift(fixture('edicao'), fixture('revogacao'));
    ev.emit('messaging-history.set', h);
    expect(msg(a, 'M04').conteudo).toEqual({ conversation: 'Reunião remarcada para quinta' });
    expect(msg(a, 'M09').tipo).toBe('apagada');
  });

  it('desligar remove os ouvintes', () => {
    const { ev, a, desligar } = montar();
    desligar();
    ev.emit('messaging-history.set', historico());
    expect(a.conversas()).toHaveLength(0);
    expect(ev.eventNames()).toHaveLength(0);
  });

  it('um erro num evento não derruba quem emitiu', () => {
    const { ev } = montar();
    const stderr = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
    expect(() => ev.emit('messages.upsert', { type: 'notify', messages: null })).not.toThrow();
    expect(stderr).toHaveBeenCalledWith(expect.stringContaining('messages.upsert'));
    stderr.mockRestore();
  });
});

describe('Armazém: proteção contra eventos fora de ordem (R13)', () => {
  it('upsert preserva jid_alt, push_name e participante quando o novo vem vazio', () => {
    const a = armazemSemeado({ mensagens: [linha({ id: 'A', jidAlt: PN, pushName: 'Fulano', participante: 'p@lid' })] });
    a.gravarMensagens([linha({ id: 'A', jidAlt: null, pushName: null, participante: null })]);
    expect(a.mensagem('A')).toMatchObject({ jidAlt: PN, pushName: 'Fulano', participante: 'p@lid' });
  });

  it('editarMensagem não ressuscita apagada', () => {
    const a = armazemSemeado({ mensagens: [linha({ id: 'A' })] });
    a.apagarMensagem(linha().jid, 'A');
    a.editarMensagem(linha().jid, 'A', { conversation: 'volta' });
    expect(a.mensagem('A')).toMatchObject({ tipo: 'apagada', conteudo: null });
  });

  it('migração nova adiciona editada sem mexer na primeira', async () => {
    const { MIGRACOES } = await import('../../src/armazem/esquema.js');
    expect(MIGRACOES).toHaveLength(2);
    expect(MIGRACOES[0]).not.toMatch(/editada/);
  });
});
