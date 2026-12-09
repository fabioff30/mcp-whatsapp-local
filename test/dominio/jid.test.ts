import { describe, expect, it } from 'vitest';
import { ehGrupo, numeroDoJid, resolverConversa } from '../../src/dominio/jid.js';
import { ErroEntrada } from '../../src/dominio/erros.js';

describe('resolverConversa', () => {
  it('converte número com DDI e formatação em JID', () => {
    expect(resolverConversa('+55 (84) 90000-0001')).toEqual({ jid: '5584900000001@s.whatsapp.net', origem: 'numero' });
  });
  it('mantém JIDs completos intactos', () => {
    expect(resolverConversa('5584900000001@s.whatsapp.net')).toEqual({ jid: '5584900000001@s.whatsapp.net', origem: 'jid' });
    expect(resolverConversa('123456789@g.us')).toEqual({ jid: '123456789@g.us', origem: 'jid' });
    expect(resolverConversa('987654321@lid')).toEqual({ jid: '987654321@lid', origem: 'jid' });
  });
  it('apara espaços em volta do JID', () => {
    expect(resolverConversa('  987654321@lid ').jid).toBe('987654321@lid');
  });
  it('rejeita número sem DDI', () => {
    expect(() => resolverConversa('84900000001')).toThrow(/DDI/);
  });
  it('rejeita texto que não é número nem JID', () => {
    expect(() => resolverConversa('fulano')).toThrow(ErroEntrada);
    expect(() => resolverConversa('')).toThrow(ErroEntrada);
  });
  it('rejeita JID com domínio desconhecido', () => {
    expect(() => resolverConversa('123@exemplo.com')).toThrow(ErroEntrada);
  });
});

describe('ehGrupo', () => {
  it('reconhece grupos', () => {
    expect(ehGrupo('1@g.us')).toBe(true);
    expect(ehGrupo('1@lid')).toBe(false);
  });
});

describe('numeroDoJid', () => {
  it('extrai dígitos de JID de telefone e ignora os demais', () => {
    expect(numeroDoJid('5584900000001@s.whatsapp.net')).toBe('5584900000001');
    expect(numeroDoJid('111@lid')).toBeNull();
    expect(numeroDoJid(undefined)).toBeNull();
  });
});
