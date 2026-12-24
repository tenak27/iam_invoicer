#!/bin/bash
# IAM Technology — essai de restauration : prouve qu'une archive chiffrée redonne bien des bases utilisables.
#
#   bash tools/sauvegarde/essai-restauration.sh [archive.tar.cms]     (depuis Git Bash, sur le poste d'IAM Technology)
#
# 1. verifier.ps1 ouvre l'archive (la dernière par défaut) dans un dossier temporaire et contrôle les empreintes ;
# 2. chaque base est restaurée dans un PostgreSQL jetable sur le serveur, sans réseau ni port ouvert ;
# 3. tables et lignes sont comptées et comparées à la base en service ; aucune donnée n'est affichée ;
# 4. le PostgreSQL jetable et la copie en clair sont effacés, même en cas d'erreur.
# Les bases en service sont seulement lues (décompte), jamais modifiées.
set -u
VPS=${VPS:-root@145.223.34.191}
ICI=$(cd "$(dirname "$0")" && pwd)
NOM="iam-essai-restauration-$$"
CLAIR=$(mktemp -d)
SSH="ssh -o BatchMode=yes -o ConnectTimeout=20 $VPS"
nettoyer() { $SSH "docker rm -fv $NOM >/dev/null 2>&1"; rm -rf "$CLAIR"; }
trap nettoyer EXIT
trap 'exit 1' INT TERM

args=(-NoProfile -ExecutionPolicy Bypass -File "$(cygpath -w "$ICI/verifier.ps1")" -Garder "$(cygpath -w "$CLAIR")")
[ -n "${1:-}" ] && args+=(-Archive "$(cygpath -w "$1")")
powershell.exe "${args[@]}" || { echo "ÉCHEC : archive refusée par verifier.ps1" >&2; exit 1; }
# Les clés ne servent pas à l'essai : effacées tout de suite
rm -rf "$CLAIR"/*/cles

# Pas de mot de passe sur ce PostgreSQL jetable : il n'a pas de réseau, seule la connexion locale existe
$SSH "docker run -d --name $NOM --network none --memory 700m -e POSTGRES_USER=iam -e POSTGRES_HOST_AUTH_METHOD=trust postgres:17-alpine >/dev/null \
  && for i in \$(seq 1 40); do docker exec $NOM psql -U iam -h 127.0.0.1 -d postgres -c 'select 1' >/dev/null 2>&1 && exit 0; sleep 1; done; exit 1" \
  || { echo "ÉCHEC : PostgreSQL jetable non démarré" >&2; exit 1; }

# Décompte exact, table par table, en une requête : « tables|lignes »
COMPTE="select count(*), coalesce(sum((xpath('/row/c/text()', query_to_xml(format('select count(*) as c from %I.%I', table_schema, table_name), false, true, '')))[1]::text::bigint), 0) from information_schema.tables where table_type = 'BASE TABLE' and table_schema not in ('pg_catalog', 'information_schema')"

echo
printf '%-16s %-22s %14s %12s %12s  %s\n' LOGICIEL BASE 'TABLES (LIVE)' LIGNES 'LIVE' RESULTAT
echecs=0; total=0
for dossier in "$CLAIR"/*/; do
  logiciel=$(basename "$dossier")
  for dump in "$dossier"bases/*.dump; do
    [ -f "$dump" ] || continue
    base=$(basename "$dump" .dump); cible="essai_$total"; total=$((total + 1))
    err=$($SSH "docker exec $NOM createdb -U iam $cible && docker exec -i $NOM pg_restore -U iam -d $cible --no-owner --no-acl --exit-on-error" < "$dump" 2>&1 >/dev/null); code=$?
    ici=$(echo "$COMPTE" | $SSH "docker exec -i $NOM psql -U iam -d $cible -At" 2>/dev/null)
    live=$(echo "$COMPTE" | $SSH "c=\$(docker ps --filter label=com.docker.compose.service=db --format '{{.Names}}|{{.Label \"com.docker.compose.project.working_dir\"}}' | grep '|/opt/$logiciel/' | cut -d'|' -f1 | head -1); docker exec -i \$c psql -U iam -d $base -At" 2>/dev/null)
    etat=OK
    if [ $code -ne 0 ]; then etat="ECHEC : $(echo "$err" | head -1 | cut -c1-120)"; echecs=$((echecs + 1))
    elif [ "${ici%%|*}" = 0 ] || [ -z "$ici" ]; then etat='ECHEC : base vide'; echecs=$((echecs + 1)); fi
    printf '%-16s %-22s %14s %12s %12s  %s\n' "$logiciel" "$base" "${ici%%|*} (${live%%|*})" "${ici##*|}" "${live##*|}" "$etat"
    $SSH "docker exec $NOM dropdb -U iam --if-exists $cible" >/dev/null 2>&1
  done
done
echo
if [ "$total" -eq 0 ]; then echo "ÉCHEC : aucune base dans l'archive"; exit 1; fi
echo "$((total - echecs))/$total bases restaurées"
[ "$echecs" -eq 0 ]
