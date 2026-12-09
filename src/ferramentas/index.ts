import type { Ferramenta } from './base.js';
import { buscarContato } from './contatos.js';
import { lerConversa, listarConversas } from './conversas.js';
import { statusWhatsapp } from './status.js';

export const FERRAMENTAS: Ferramenta<any>[] = [statusWhatsapp, listarConversas, lerConversa, buscarContato];
