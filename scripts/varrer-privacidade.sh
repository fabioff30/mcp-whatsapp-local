#!/usr/bin/env bash
# Varredura de privacidade antes de publicar: procura dados pessoais nos arquivos do repositório,
# em todos os commits (conteúdo dos arquivos e mensagens) e nos autores dos commits.
# Uso: bash scripts/varrer-privacidade.sh [--so-conteudo]
#   --so-conteudo (ou VARREDURA_SO_CONTEUDO=1): deixa de fora só o que identifica quem fez o
#   commit: o nome e o e-mail de autor e committer e, nas mensagens, as linhas de assinatura no
#   formato "Algo-by: ..." (Signed-off-by, Co-authored-by...). Arquivos, conteúdo de todos os
#   commits e o resto das mensagens continuam conferidos. É o que o CI usa, para que PRs de
#   outras pessoas não falhem. Sem a opção, confere tudo (padrão local).
# Sai com 0 se não achar nada, 1 se achar (e lista onde) e 2 se não conseguir conferir.
# Na dúvida, falha: um erro de qualquer comando conta como "não deu para conferir" (saída 2).
#
# Os termos abaixo estão partidos ('ab''cd') de propósito: assim este arquivo não acusa a si mesmo.
set -euo pipefail

falhar() {
  echo "A varredura não conseguiu conferir: $1. Nada foi aprovado." >&2
  exit 2
}

uso() {
  echo "Uso: bash scripts/varrer-privacidade.sh [--so-conteudo]"
}

so_conteudo=0
[ "${VARREDURA_SO_CONTEUDO:-}" = 1 ] && so_conteudo=1
for arg in "$@"; do
  case "$arg" in
    --so-conteudo) so_conteudo=1 ;;
    -h | --ajuda | --help)
      uso
      exit 0
      ;;
    *)
      echo "Opção desconhecida: $arg" >&2
      uso >&2
      exit 2
      ;;
  esac
done

raiz=$(git rev-parse --show-toplevel) || falhar "não estou dentro de um repositório git"
cd "$raiz"

# Termos proibidos (o nome com F maiúsculo, com e sem acento; o último sem diferenciar maiúsculas).
termos='4598''3834|market''ing-126|whatsapp''-leads|ff''media|fabio''fariasf|F(?:a|á)bio|@gm''ail\.com|(?i:evo''lution)'
# O login só pode aparecer em endereços github: e github.com/.
login='(?<!github:)(?<!github\.com/)fabio''ff30'
# Número com DDI, só dígitos (55 + 10 ou 11 dígitos). Os fictícios 55849000000NN são permitidos.
numero='(?<!\d)(?!55849000000\d\d(?!\d))55\d{10,11}(?!\d)'
# Número escrito com separadores: "+55 84 9xxxx-xxxx", "(84) 9xxxx-xxxx", "5584 9xxxx-xxxx",
# "84 xxxx-xxxx" ou "+55 84 9xxxxxxxx". Os fictícios do DDD 84 com 90000-00NN são permitidos.
ficticio='(?:\+?55[\s.-]?)?\(?84\)?[\s.-]?90000-?00\d\d(?!\d)'
formatado='(?<!\w)(?!'"$ficticio"')(?:(?:\+?55[\s.-]?)?\(?\d{2}\)?[\s.-]?9?\d{4}-\d{4}|\+55[\s.-]?\(?\d{2}\)?[\s.-]?9?\d{4}[\s.-]?\d{4})(?!\d)'
padrao="$termos|$login|$numero|$formatado"

# Autor e committer permitidos: o endereço noreply do GitHub do dono do repositório.
autor_permitido='fabio''ff30 <4598''3834+fabio''ff30@users.noreply.github.com>'

command -v perl >/dev/null 2>&1 || falhar "o perl não está instalado"

# git grep sai 0 quando acha, 1 quando não acha e outro código em erro (por exemplo, git sem
# suporte a expressões Perl). Escreve os achados no stdout; em erro, sai com 2.
procurar() {
  local status=0
  git grep "$@" || status=$?
  [ "$status" -le 1 ] || falhar "o git grep terminou com erro $status (o git precisa aceitar expressões Perl, git grep -P)"
}

achou=0
relatar() {
  local titulo=$1 saida=$2
  if [ -n "$saida" ]; then
    achou=1
    echo "== $titulo"
    echo "$saida"
    echo
  fi
}

# Confere antes que o git aceita -P, para não confiar num "não achei" falso.
procurar -qP -e '(?<!x)y' -- 'caminho-que-nao-existe' >/dev/null

# 1. Arquivos atuais (os versionados e os novos ainda não commitados; os ignorados ficam de fora).
saida=$(procurar --untracked -nIP -e "$padrao") || exit 2
relatar "Arquivos atuais" "$saida"

# 2. Conteúdo dos arquivos em todos os commits, um commit por vez (sem lista de argumentos
#    gigante). Mostra cada trecho uma vez, no commit mais antigo em que aparece.
commits=$(git rev-list --all --reverse) || falhar "o git rev-list falhou"
if [ -n "$commits" ]; then
  achados=""
  for c in $commits; do
    saida=$(procurar -IP -e "$padrao" "$c") || exit 2
    [ -z "$saida" ] || achados="$achados$saida"$'\n'
  done
  saida=$(printf '%s' "$achados" |
    awk 'NF { chave = substr($0, 42); if (!(chave in visto)) { visto[chave] = 1; print substr($0, 1, 7) substr($0, 41) } }') ||
    falhar "o awk falhou"
  relatar "Histórico (commit:arquivo:trecho)" "$saida"

  # 3. Mensagens dos commits. Com --so-conteudo, sem as linhas "Algo-by: nome <e-mail>".
  if [ "$so_conteudo" -eq 1 ]; then
    # Um registro por commit (separados por \x1e): hash, \0 e a mensagem inteira.
    saida=$(
      git log --all --format='%h%x00%B%x1e' |
        PADRAO="$padrao" perl -0036 -ne '
          chomp;
          s/^\n+//;
          my ($hash, $mensagem) = split /\x00/, $_, 2;
          next unless defined $mensagem;
          my @linhas = split /\n/, $mensagem;
          my $assunto = $linhas[0] // "";
          print "$hash $assunto\n" if grep { !/^[A-Za-z-]+-by: / && /$ENV{PADRAO}/ } @linhas;
        '
    ) || falhar "a conferência das mensagens de commit falhou"
  else
    saida=$(git log --all -P --grep="$padrao" --format='%h %s') || falhar "o git log --grep falhou"
  fi
  relatar "Mensagens de commit" "$saida"

  # 4. Autores e committers, tirando antes o endereço permitido (pulado com --so-conteudo).
  if [ "$so_conteudo" -eq 1 ]; then
    echo "Não conferidos (--so-conteudo): autores, committers e linhas \"Algo-by:\" das mensagens."
  else
    saida=$(
      git log --all --format='%h %an <%ae> | %cn <%ce>' |
        AUTOR="$autor_permitido" PADRAO="$padrao" perl -ne '
          my $linha = $_;
          (my $resto = $linha) =~ s/\Q$ENV{AUTOR}\E//g;
          print $linha if $resto =~ /$ENV{PADRAO}/;
        '
    ) || falhar "a conferência dos autores falhou"
    relatar "Autores de commit" "$saida"
  fi
fi

if [ "$achou" -ne 0 ]; then
  echo "Achei possíveis dados pessoais (lista acima). Corrija antes de publicar." >&2
  exit 1
fi
echo "Varredura de privacidade: nada encontrado."
