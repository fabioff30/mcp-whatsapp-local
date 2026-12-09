import { z } from 'zod';
import { ENVIOS_POR_HORA } from '../config.js';
import { ErroEntrada } from '../dominio/erros.js';
import { resolverConversa } from '../dominio/jid.js';
import { ErroWhatsapp } from '../whatsapp/tipos.js';
import { definir, atualizar } from './base.js';
import { nomeDoContato } from './conversas.js';
import { jidDaConversa } from './resolver.js';

const RECEBIDAS_PADRAO = 50;

export const enviarMensagem = definir({
  nome: 'enviar_mensagem',
  descricao:
    'Envia de verdade uma mensagem de texto pelo seu WhatsApp, em seu nome. ' +
    'Use o jid de listar_conversas/buscar_contato/pendencias (preferível) ou um número com DDI. ' +
    'responder_a cita uma mensagem (id de ler_conversa). ' +
    'Antes de enviar, confirme com a pessoa o destinatário e o texto.',
  schema: z.object({
    conversa: z.string().min(1).describe('jid da conversa ou número com DDI'),
    texto: z.string().min(1).max(4096).describe('texto da mensagem'),
    responder_a: z.string().min(1).optional().describe('id da mensagem a citar (opcional)'),
  }),
  anotacoes: { readOnlyHint: false, destructiveHint: true, openWorldHint: true },
  async executar(a, { armazem, conexao, agora }) {
    const agoraS = Math.floor(agora().getTime() / 1000);
    if (armazem.enviosDesde(agoraS - 3600) >= ENVIOS_POR_HORA) {
      throw new ErroEntrada(`Limite de ${ENVIOS_POR_HORA} mensagens por hora atingido. Este projeto é para uso pessoal; tente mais tarde.`);
    }

    // Reserva a vaga já, sem await entre a conferência e o registro: chamadas simultâneas
    // (ou de outro processo, pelo SQLite) enxergam a vaga ocupada.
    const vaga = armazem.registrarEnvio(agoraS);
    let jid: string;
    let citada = null;
    try {
      const alvo = resolverConversa(a.conversa);
      jid = alvo.jid;
      if (jid.endsWith('@s.whatsapp.net')) {
        // Conversa já guardada (inclusive @lid, achada pelo telefone): usa o jid dela e não abre outra.
        const guardada = armazem.jidPorNumero(jid);
        if (guardada) jid = guardada;
        else if (alvo.origem === 'numero') {
          const r = await conexao.numeroNoWhatsapp(jid.slice(0, -'@s.whatsapp.net'.length));
          if (!r.existe || !r.jid) throw new ErroEntrada('Esse número não tem WhatsApp.');
          jid = r.jid;
        }
      }
      if (a.responder_a) {
        citada = armazem.mensagem(a.responder_a, jid);
        if (!citada) throw new ErroEntrada('Não achei a mensagem a ser respondida; confira o id em ler_conversa.');
      }
    } catch (e) {
      // Nada foi enviado ainda: devolve a vaga.
      armazem.cancelarEnvio(vaga);
      throw e;
    }

    let enviado: { id: string };
    try {
      enviado = await conexao.enviarTexto(jid, a.texto, citada ?? undefined);
    } catch (e) {
      // Só devolve a vaga quando é certo que não saiu. Uma falha ambígua (a mensagem pode ter
      // ido) mantém a vaga: o teto falha fechado.
      const certo = e instanceof ErroEntrada || (e instanceof ErroWhatsapp && e.codigo !== 'falha');
      if (certo) armazem.cancelarEnvio(vaga);
      throw e;
    }

    const contatos = new Map(armazem.contatos().map((c) => [c.jid, c]));
    const conversa = armazem.conversas().find((c) => c.jid === jid);
    const nome = conversa
      ? conversa.nome?.trim() || nomeDoContato(conversa, contatos)
      : (contatos.get(jid)?.nome?.trim() || contatos.get(jid)?.pushName?.trim() || null);
    return { enviado: true, id: enviado.id, para_jid: jid, para_nome: nome };
  },
});

export const marcarComoLida = definir({
  nome: 'marcar_como_lida',
  descricao:
    'Marca mensagens recebidas de uma conversa como lidas. Sem ids, marca as 50 mensagens recebidas mais recentes da conversa.',
  schema: z.object({
    conversa: z.string().min(1).describe('jid da conversa ou número com DDI'),
    ids: z.array(z.string().min(1)).min(1).max(100).optional().describe('ids das mensagens (opcional)'),
  }),
  anotacoes: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true },
  async executar(a, deps) {
    const { armazem, conexao } = deps;
    const { jid } = jidDaConversa(a.conversa, armazem);
    let itens: { id: string; participante: string | null }[];
    if (a.ids) {
      itens = a.ids.map((id) => ({ id, participante: armazem.mensagem(id, jid)?.participante ?? null }));
    } else {
      await atualizar(deps);
      itens = [];
      // Percorre da mais recente para trás até juntar as recebidas necessárias.
      for (let pagina = 1; itens.length < RECEBIDAS_PADRAO; pagina++) {
        const r = armazem.mensagens({ jid, pagina, limite: 100 });
        for (const m of r.registros) {
          if (!m.deMim && itens.length < RECEBIDAS_PADRAO) itens.push({ id: m.id, participante: m.participante });
        }
        if (pagina >= r.paginas) break;
      }
    }
    if (itens.length === 0) return { marcadas: 0 };
    await conexao.marcarLidas(jid, itens);
    armazem.zerarNaoLidas(jid);
    return { marcadas: itens.length };
  },
});
