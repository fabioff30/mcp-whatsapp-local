import { z } from 'zod';
import { ehGrupo, numeroDoJid } from '../dominio/jid.js';
import { normalizar } from '../dominio/texto.js';
import { atualizar, definir } from './base.js';
import { numeroDoChat } from './conversas.js';

type Candidato = {
  jid: string;
  nome: string | null;
  numero: string | null;
  grupo: boolean;
  temConversa: boolean;
  jidAlt: string | null;
};

export const buscarContato = definir({
  nome: 'buscar_contato',
  descricao:
    'Procura contatos e conversas por trecho do nome ou do número (sem diferenciar maiúsculas nem acentos). ' +
    'Devolve até 20, com o jid para usar nas outras ferramentas.',
  schema: z.object({ termo: z.string().trim().min(2).describe('trecho do nome ou do número') }),
  anotacoes: { readOnlyHint: true, openWorldHint: false },
  async executar(a, deps) {
    const { aviso } = await atualizar(deps);
    const porJid = new Map<string, Candidato>();
    for (const c of deps.armazem.contatos()) {
      porJid.set(c.jid, {
        jid: c.jid,
        nome: c.nome?.trim() || c.pushName?.trim() || null,
        numero: numeroDoJid(c.jid) ?? numeroDoJid(c.jidAlt),
        grupo: ehGrupo(c.jid),
        temConversa: false,
        jidAlt: c.jidAlt,
      });
    }
    for (const c of deps.armazem.conversas()) {
      const atual = porJid.get(c.jid);
      porJid.set(c.jid, {
        jid: c.jid,
        nome: atual?.nome || c.nome?.trim() || null,
        numero: numeroDoChat(c) ?? atual?.numero ?? null,
        grupo: ehGrupo(c.jid),
        temConversa: true,
        jidAlt: c.jidAlt ?? atual?.jidAlt ?? null,
      });
    }
    // A mesma pessoa pode estar como contato de telefone e como @lid: fica só a entrada @lid.
    const unicos = [...porJid.values()].filter(
      (c) => !(c.jid.endsWith('@s.whatsapp.net') && c.jidAlt && porJid.has(c.jidAlt)),
    );
    const termo = normalizar(a.termo);
    const digitos = a.termo.replace(/\D/g, '');
    const achados = unicos.filter(
      (c) => (c.nome && normalizar(c.nome).includes(termo)) || (digitos.length >= 4 && c.numero?.includes(digitos)),
    );
    achados.sort((x, y) => Number(y.temConversa) - Number(x.temConversa) || (x.nome ?? '').localeCompare(y.nome ?? ''));
    const r: Record<string, unknown> = {
      contatos: achados.slice(0, 20).map(({ temConversa: _t, jidAlt: _a, ...c }) => c),
    };
    if (aviso) r.aviso = aviso;
    return r;
  },
});
