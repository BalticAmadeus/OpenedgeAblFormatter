#!/bin/bash
set -euo pipefail
mkdir -p /inputs/src /inputs/bootstrap /work/db /work/rcode /work/tmp
cp -a /source/. /inputs/src/
cp -a /bootstrap/. /inputs/bootstrap/
chmod -R a-w /inputs/src /inputs/bootstrap
cp /results/roots.txt /work/roots.txt
publish() {
    find /work -maxdepth 1 -type f \( -name '*.txt' -o -name '*.tsv' \) -exec cp '{}' /results/ \;
}
trap publish EXIT
cd /inputs/src
find . -type f \( -name '*.p' -o -name '*.w' -o -name '*.cls' -o -name '*.i' \) -printf '%P\n' | sort > /work/sources.txt
while IFS= read -r directory; do mkdir -p "/work/rcode/$directory"; done < <(find . -type d -printf '%P\n')
cd /work/db
cat "$DLC/version" > /work/compiler-version.txt
flags=(-b -zn -inp 18000 -yy 1950 -tok 1600 -D 150 -mmax 65534 -s 63 -T /work/tmp)
for database in dictdb temp-db ab sports; do prodb "$database" empty; done

area_number=10
while IFS= read -r area; do
    printf 'd "%s":%d,32;8 .\n' "$area" "$area_number"
    area_number=$((area_number + 1))
done < <(sed -n 's/^ *AREA "\(.*\)".*/\1/p' /sports.df | sort -u) > sports-add.st
if [ -s sports-add.st ]; then prostrct add sports sports-add.st > /work/sports-storage.txt 2>&1; fi

for database in temp-db ab sports; do
    _progres "${flags[@]}" -db "/work/db/$database" -1 -p /harness/setup-schema.p -param "$database" > "/work/schema-$database.txt" 2>&1
    awk -F'|' -v db="$database" '$1=="SCHEMA" && $2==db && $3>0 {ok=1} END {exit !ok}' /work/schema-load.txt
done
printf 'd "audit area":25,32;8 .\n' > audit.st
prostrct add dictdb audit.st > /work/auditing.txt 2>&1
printf 'y\n' | _proutil dictdb -C enableauditing area "audit area" indexarea "audit area" >> /work/auditing.txt 2>&1
_proutil dictdb -C enabletablepartitioning > /work/partitioning.txt 2>&1
echo "Compiling $(wc -l < /work/sources.txt) source units..."
_progres "${flags[@]}" -db /work/db/dictdb -ld DICTDB -1 -p /harness/compile.p > /work/compiler-console.txt 2>&1
grep '^COMPLETE' /work/diagnostics.tsv
(cd /work/rcode; find . -type f -name '*.r' -printf '%P\n' | sort) > /work/outputs.txt
