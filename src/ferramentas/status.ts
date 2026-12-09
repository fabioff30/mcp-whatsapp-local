import { z } from 'zod';
import { formatarData } from '../dominio/datas.js';
import type { EstadoWhatsapp } from '../whatsapp/tipos.js';
import { definir } from './base.js';

const EXPLICACAO: Record<EstadoWhatsapp, string> = {
  nao_conectado: 'Seu WhatsApp ainda não está conectado. Peça: "conecta meu WhatsApp" e informe seu número com DDD.',
  sincronizando: 'Conectado. Ainda estou trazendo o histórico de conversas; pode demorar alguns minutos.',
  pronto: 'Conectado e funcionando.',
  em_uso_por_outro_app: 'Outro aplicativo está usando o WhatsApp agora; tente de novo em instantes.',
  sessao_encerrada:
    'O celular desconectou este computador (ou ficou mais de 30 dias sem uso). Peça para conectar de novo.',
};

export const statusWhatsapp = definir({
  nome: 'status_whatsapp',
  descricao:
    'Mostra se o seu WhatsApp está conectado, o progresso da sincronização do histórico e até quando vão os dados guardados.',
  schema: z.object({}),
  anotacoes: { readOnlyHint: true, openWorldHint: false },
  async executar(_args, { conexao, armazem }) {
    // Não chama garantirAtualizado: o status não deve abrir a conexão nem esperar por ela.
    const e = conexao.estado();
    const desde = armazem.maisAntigaTs();
    return {
      estado: e.estado,
      explicacao: EXPLICACAO[e.estado],
      progresso_sincronizacao: e.progresso,
      ultima_sincronizacao: e.ultimaSincronizacao ? formatarData(e.ultimaSincronizacao) : null,
      historico_desde: desde ? formatarData(desde) : null,
    };
  },
});
