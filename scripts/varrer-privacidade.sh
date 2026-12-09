#!/usr/bin/env bash
# Varredura de privacidade antes de publicar: procura dados pessoais nos arquivos do repositório,
# em todos os commits (conteúdo dos arquivos e mensagens) e nos autores dos commits.
# Uso: bash scripts/varrer-privacidade.sh
# Sai com 0 se não achar nada e com 1 se achar (e lista onde).
#
# Os termos abaixo estão partidos ('ab''cd') de propósito: assim este arquivo não acusa a si mesmo.
set -euo pipefail

cd "$(git rev-parse --show-toplevel)"

# Termos proibidos (o nome com F maiúsculo, com e sem acento; o último sem diferenciar maiúsculas).
termos='4598''3834|market''ing-126|whatsapp''-leads|ff''media|fabio''fariasf|F(?:a|á)bio|@gm''ail\.com|(?i:evo''lution)'
# O login só pode aparecer em endereços github: e github.com/.
login='(?<!github:)(?<!github\.com/)fabio''ff30'
# Número brasileiro com DDI (55 + 10 ou 11 dígitos). Os fictícios 55849000000NN são permitidos.
numero='(?<!\d)(?!55849000000\d\d(?!\d))55\d{10,11}(?!\d)'
padrao="$termos|$login|$numero"

# Autor e committer permitidos: o endereço noreply do GitHub do dono do repositório.
autor_permitido='fabio''ff30 <4598''3834+fabio''ff30@users.noreply.github.com>'

# Confere se o git entende expressões Perl (sai 1 sem achar nada; 128 se não tiver suporte).
set +e
git grep -qP -e '(?<!x)y' -- 'caminho-que-nao-existe' >/dev/null 2>&1
suporte=$?
set -e
if [ "$suporte" -gt 1 ]; then
  echo "O git desta máquina não aceita expressões Perl (git grep -P). Instale um git com PCRE e rode de novo." >&2
  exit 2
fi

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

# 1. Arquivos atuais (os versionados e os novos ainda não commitados; os ignorados ficam de fora).
relatar "Arquivos atuais" "$(git grep --untracked -nIP -e "$padrao" || true)"

# 2. Conteúdo dos arquivos em todos os commits. Mostra cada trecho uma vez, no commit mais antigo.
# (Sem mapfile: o bash 3.2 do macOS não tem.)
commits=$(git rev-list --all --reverse)
if [ -n "$commits" ]; then
  relatar "Histórico (commit:arquivo:trecho)" "$(
    # shellcheck disable=SC2086 # um commit por palavra
    { git grep -IP -e "$padrao" $commits || true; } |
      awk '{ chave = substr($0, 42); if (!(chave in visto)) { visto[chave] = 1; print substr($0, 1, 7) substr($0, 41) } }'
  )"

  # 3. Mensagens dos commits.
  relatar "Mensagens de commit" "$(git log --all -P --grep="$padrao" --format='%h %s' || true)"

  # 4. Autores e committers fora o endereço permitido.
  relatar "Autores de commit" "$(
    git log --all --format='%h %an <%ae> | %cn <%ce>' |
      AUTOR="$autor_permitido" PADRAO="$padrao" perl -ne '
        my $linha = $_;
        (my $resto = $linha) =~ s/\Q$ENV{AUTOR}\E//g;
        print $linha if $resto =~ /$ENV{PADRAO}/;
      '
  )"
fi

if [ "$achou" -ne 0 ]; then
  echo "Achei possíveis dados pessoais (lista acima). Corrija antes de publicar." >&2
  exit 1
fi
echo "Varredura de privacidade: nada encontrado."
