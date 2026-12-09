import { describe, expect, it } from 'vitest';
import { FERRAMENTAS } from '../../src/ferramentas/index.js';
import { ENVIOS_POR_HORA } from '../../src/config.js';
import { ErroWhatsapp } from '../../src/whatsapp/tipos.js';
import { armazemSemeado } from '../ajuda/armazem.js';
import { conectar } from '../ajuda/cliente-mcp.js';
import { AGORA, conexaoFalsa, deps } from '../ajuda/conexao-falsa.js';
import { linha } from '../ajuda/linhas.js';

const get = (nome: string) => FERRAMENTAS.find((f) => f.nome === nome)!;
const LID = '111111111111111@lid';
const PN = '5584900000001@s.whatsapp.net';
const AGORA_S = Math.floor(AGORA.getTime() / 1000);
const enviosDe = (c: ReturnType<typeof conexaoFalsa>) => c.chamadas.filter((x) => x.metodo === 'enviarTexto');

describe('enviar_mensagem', () => {
  it('é anotada como ação destrutiva com efeito externo', () => {
    expect(get('enviar_mensagem').anotacoes).toMatchObject({ readOnlyHint: false, destructiveHint: true, openWorldHint: true });
    expect(get('enviar_mensagem').descricao).toMatch(/envia de verdade/i);
    expect(get('enviar_mensagem').descricao).toContain('Antes de enviar, confirme com a pessoa o destinatário e o texto.');
  });

  it('número desconhecido valida com numeroNoWhatsapp e envia para o jid devolvido', async () => {
    const conexao = conexaoFalsa({ numeroNoWhatsapp: async () => ({ existe: true, jid: '5584900000031@s.whatsapp.net' }) });
    const armazem = armazemSemeado();
    const { chamar } = await conectar(deps(armazem, conexao));
    const r = await chamar('enviar_mensagem', { conversa: '+55 84 90000-0001', texto: 'Oi!' });
    expect(conexao.chamadas.find((c) => c.metodo === 'numeroNoWhatsapp')!.args).toEqual(['5584900000001']);
    expect(enviosDe(conexao)[0].args).toEqual(['5584900000031@s.whatsapp.net', 'Oi!', undefined]);
    expect(r.json).toEqual({ enviado: true, id: 'ENVIADA1', para_jid: '5584900000031@s.whatsapp.net', para_nome: null });
    expect(armazem.enviosDesde(AGORA_S - 1)).toBe(1);
  });

  it('número sem WhatsApp: recusa e não envia', async () => {
    const conexao = conexaoFalsa({ numeroNoWhatsapp: async () => ({ existe: false, jid: null }) });
    const { chamar } = await conectar(deps(armazemSemeado(), conexao));
    const r = await chamar('enviar_mensagem', { conversa: '5584900000099', texto: 'Oi' });
    expect(r.erro).toBe(true);
    expect(r.texto).toBe('Esse número não tem WhatsApp.');
    expect(enviosDe(conexao)).toHaveLength(0);
  });

  it('envio por número com conversa @lid existente usa o @lid', async () => {
    const armazem = armazemSemeado({
      conversas: [{ jid: LID, jidAlt: PN, nome: 'Contato A', ultimaTs: 1796000000 }],
    });
    for (const entrada of ['5584900000001', '+55 (84) 90000-0001', PN]) {
      const conexao = conexaoFalsa();
      const { chamar } = await conectar(deps(armazem, conexao));
      const r = await chamar('enviar_mensagem', { conversa: entrada, texto: 'Oi' });
      expect(enviosDe(conexao)[0].args[0]).toBe(LID);
      expect(conexao.chamadas.some((c) => c.metodo === 'numeroNoWhatsapp')).toBe(false);
      expect(r.json).toMatchObject({ para_jid: LID, para_nome: 'Contato A' });
    }
  });

  it('JID de grupo e @lid vão direto, sem validar número', async () => {
    for (const jid of ['120363000000000001@g.us', LID]) {
      const conexao = conexaoFalsa();
      const { chamar } = await conectar(deps(armazemSemeado(), conexao));
      const r = await chamar('enviar_mensagem', { conversa: jid, texto: 'Oi' });
      expect(conexao.chamadas.some((c) => c.metodo === 'numeroNoWhatsapp')).toBe(false);
      expect(r.json.para_jid).toBe(jid);
    }
  });

  it('para_nome cai para o contato quando a conversa não tem nome', async () => {
    const armazem = armazemSemeado({
      conversas: [{ jid: LID, jidAlt: PN, ultimaTs: 1796000000 }],
      contatos: [{ jid: PN, pushName: 'Fulano' }],
    });
    const { chamar } = await conectar(deps(armazem));
    expect((await chamar('enviar_mensagem', { conversa: LID, texto: 'Oi' })).json.para_nome).toBe('Fulano');
  });

  it('responder_a monta citada com a linha guardada', async () => {
    const citada = linha({ jid: LID, id: 'M10', conteudo: { conversation: 'topa?' } });
    const conexao = conexaoFalsa();
    const { chamar } = await conectar(deps(armazemSemeado({ mensagens: [citada] }), conexao));
    await chamar('enviar_mensagem', { conversa: LID, texto: 'Fechado', responder_a: 'M10' });
    expect(enviosDe(conexao)[0].args).toEqual([LID, 'Fechado', citada]);
  });

  it('responder_a inexistente: recusa e não envia', async () => {
    const conexao = conexaoFalsa();
    const { chamar } = await conectar(deps(armazemSemeado(), conexao));
    const r = await chamar('enviar_mensagem', { conversa: LID, texto: 'Oi', responder_a: 'NAO' });
    expect(r.erro).toBe(true);
    expect(r.texto).toBe('Não achei a mensagem a ser respondida; confira o id em ler_conversa.');
    expect(enviosDe(conexao)).toHaveLength(0);
  });

  it('31º envio na mesma hora é recusado', async () => {
    const armazem = armazemSemeado();
    for (let i = 0; i < ENVIOS_POR_HORA - 1; i++) armazem.registrarEnvio(AGORA_S - 60 * i);
    armazem.registrarEnvio(AGORA_S - 7200); // fora da janela, não conta
    const conexao = conexaoFalsa();
    const { chamar } = await conectar(deps(armazem, conexao));
    expect((await chamar('enviar_mensagem', { conversa: LID, texto: '30º' })).erro).toBe(false);
    const r = await chamar('enviar_mensagem', { conversa: LID, texto: '31º' });
    expect(r.erro).toBe(true);
    expect(r.texto).toBe('Limite de 30 mensagens por hora atingido. Este projeto é para uso pessoal; tente mais tarde.');
    expect(enviosDe(conexao)).toHaveLength(1);
  });

  it('envio com WhatsApp em uso por outro app devolve a mensagem de em_uso e não conta', async () => {
    const msg = 'Outro aplicativo está usando o WhatsApp agora; tente de novo em instantes.';
    const armazem = armazemSemeado();
    const conexao = conexaoFalsa({ enviarTexto: async () => { throw new ErroWhatsapp('em_uso', msg); } });
    const { chamar } = await conectar(deps(armazem, conexao));
    const r = await chamar('enviar_mensagem', { conversa: LID, texto: 'Oi' });
    expect(r.erro).toBe(true);
    expect(r.texto).toBe(msg);
    expect(armazem.enviosDesde(0)).toBe(0);
  });

  it('envios simultâneos não passam do teto por hora', async () => {
    const armazem = armazemSemeado();
    for (let i = 0; i < ENVIOS_POR_HORA - 1; i++) armazem.registrarEnvio(AGORA_S - 60);
    const conexao = conexaoFalsa({
      numeroNoWhatsapp: async (d) => { await new Promise((ok) => setTimeout(ok, 5)); return { existe: true, jid: `${d}@s.whatsapp.net` }; },
      enviarTexto: async () => { await new Promise((ok) => setTimeout(ok, 20)); return { id: 'X' }; },
    });
    const { chamar } = await conectar(deps(armazem, conexao));
    const rs = await Promise.all(Array.from({ length: ENVIOS_POR_HORA + 2 }, (_, i) => chamar('enviar_mensagem', { conversa: `558490000${String(1000 + i)}`, texto: 'Oi' })));
    expect(enviosDe(conexao).length).toBe(1);
    expect(rs.filter((r) => !r.erro)).toHaveLength(1);
    expect(armazem.enviosDesde(AGORA_S - 3600)).toBe(ENVIOS_POR_HORA);
  });

  it('falha ambígua mantém a vaga; falha certa e validação devolvem', async () => {
    const casos: [Error | null, number][] = [
      [new ErroWhatsapp('falha', 'Confira no celular antes de tentar de novo.'), 1],
      [new ErroWhatsapp('em_uso', 'em uso'), 0],
      [new ErroWhatsapp('nao_conectado', 'não conectado'), 0],
    ];
    for (const [erro, esperado] of casos) {
      const armazem = armazemSemeado();
      const conexao = conexaoFalsa({ enviarTexto: async () => { throw erro; } });
      const { chamar } = await conectar(deps(armazem, conexao));
      await chamar('enviar_mensagem', { conversa: LID, texto: 'Oi' });
      expect(armazem.enviosDesde(0)).toBe(esperado);
    }
    const armazem = armazemSemeado();
    const { chamar } = await conectar(deps(armazem, conexaoFalsa({ numeroNoWhatsapp: async () => ({ existe: false, jid: null }) })));
    await chamar('enviar_mensagem', { conversa: '5584900000099', texto: 'Oi' });
    expect(armazem.enviosDesde(0)).toBe(0);
  });

  it('rejeita texto vazio', async () => {
    const conexao = conexaoFalsa();
    const { chamar } = await conectar(deps(armazemSemeado(), conexao));
    expect((await chamar('enviar_mensagem', { conversa: LID, texto: '' })).erro).toBe(true);
    expect(enviosDe(conexao)).toHaveLength(0);
  });
});

describe('marcar_como_lida', () => {
  it('é idempotente e não destrutiva', () => {
    expect(get('marcar_como_lida').anotacoes).toMatchObject({ readOnlyHint: false, destructiveHint: false, idempotentHint: true });
  });

  it('marca os ids informados, com participante, e zera as não lidas', async () => {
    const grupo = '120363000000000001@g.us';
    const armazem = armazemSemeado({
      conversas: [{ jid: grupo, naoLidas: 3 }],
      mensagens: [linha({ jid: grupo, id: 'G1', participante: '5584900000007@s.whatsapp.net' })],
    });
    const conexao = conexaoFalsa();
    const { chamar } = await conectar(deps(armazem, conexao));
    const r = await chamar('marcar_como_lida', { conversa: grupo, ids: ['G1', 'G2'] });
    expect(conexao.chamadas.find((c) => c.metodo === 'marcarLidas')!.args).toEqual([
      grupo,
      [{ id: 'G1', participante: '5584900000007@s.whatsapp.net' }, { id: 'G2', participante: null }],
    ]);
    expect(r.json).toEqual({ marcadas: 2 });
    expect(armazem.conversas()[0].naoLidas).toBe(0);
  });

  it('sem ids: marca as recebidas, ignorando as minhas', async () => {
    const armazem = armazemSemeado({
      conversas: [{ jid: LID, naoLidas: 2 }],
      mensagens: [
        linha({ jid: LID, id: 'R1', ts: 100 }),
        linha({ jid: LID, id: 'E1', ts: 101, deMim: true }),
        linha({ jid: LID, id: 'R2', ts: 102 }),
      ],
    });
    const conexao = conexaoFalsa();
    const { chamar } = await conectar(deps(armazem, conexao));
    const r = await chamar('marcar_como_lida', { conversa: LID });
    expect((conexao.chamadas.find((c) => c.metodo === 'marcarLidas')!.args[1] as any[]).map((i) => i.id)).toEqual(['R2', 'R1']);
    expect(r.json).toEqual({ marcadas: 2 });
  });

  it('sem ids: pega no máximo as 50 recebidas mais recentes', async () => {
    const mensagens = Array.from({ length: 130 }, (_, i) => linha({ jid: LID, id: `R${i}`, ts: 1000 + i }));
    const conexao = conexaoFalsa();
    const { chamar } = await conectar(deps(armazemSemeado({ conversas: [{ jid: LID }], mensagens }), conexao));
    const r = await chamar('marcar_como_lida', { conversa: LID });
    const itens = conexao.chamadas.find((c) => c.metodo === 'marcarLidas')!.args[1] as any[];
    expect(r.json.marcadas).toBe(50);
    expect(itens[0].id).toBe('R129');
    expect(itens[49].id).toBe('R80');
  });

  it('número com conversa @lid usa o @lid', async () => {
    const armazem = armazemSemeado({ conversas: [{ jid: LID, jidAlt: PN }] });
    const conexao = conexaoFalsa();
    const { chamar } = await conectar(deps(armazem, conexao));
    await chamar('marcar_como_lida', { conversa: '5584900000001', ids: ['M10'] });
    expect(conexao.chamadas.find((c) => c.metodo === 'marcarLidas')!.args[0]).toBe(LID);
  });

  it('nada para marcar: não chama a conexão', async () => {
    const conexao = conexaoFalsa();
    const { chamar } = await conectar(deps(armazemSemeado(), conexao));
    expect((await chamar('marcar_como_lida', { conversa: LID })).json).toEqual({ marcadas: 0 });
    expect(conexao.chamadas.some((c) => c.metodo === 'marcarLidas')).toBe(false);
  });
});
