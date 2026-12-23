#!/usr/bin/env bash
# Reproduz a montagem que trava no Linux, fotografa o ffmpeg parado e repete o mesmo comando com uma mudança de cada vez.
cd testes/app-casos; PORT=4420 node server.mjs & sleep 2; cd ../..
E=testes/app-casos/.feature-video-studio; mkdir -p $E/tmp; cp testes/app-casos/roteiro.ts $E/tmp/roteiro.ts
FV_STEP_LIMIT_MIN=4 node skills/feature-video/scripts/fv.mjs run all --project testes/app-casos > saida.log 2>&1 &
for i in $(seq 1 80); do
  sleep 3; grep -q "VIDEO PRONTO\|\[erro\]\|PAROU\|Falta o roteiro" saida.log && break
  P=$(pgrep -f "ffmpeg.*filtro" | head -1); [ -z "$P" ] && continue
  if [ "$P" = "$ANTES" ]; then V=$((V+1)); else V=0; ANTES=$P; fi
  [ "$V" -ge 15 ] && break   # o mesmo ffmpeg há mais de 45 s
done
tail -n 25 saida.log
P=$(pgrep -f "ffmpeg.*filtro" | head -1)
[ -z "$P" ] && { echo "NAO TRAVOU"; exit 0; }
echo "== TRAVADO: pid $P"; mkdir -p foto; tr '\0' '\n' < /proc/$P/cmdline > foto/comando.txt; cat foto/comando.txt | tail -n 45
ps -Lo tid,stat,pcpu,time,wchan:28,comm -p $P; free -m | head -2
F=$(grep "\.filtro$" foto/comando.txt); echo "== filtro $F"; cat "$F"; D=$(dirname "$F"); ls -la "$D" | tail -n 60
cp -r "$D" foto/trechos; cp -r $E/tmp/raw foto/raw 2>/dev/null
sudo apt-get install -y -q gdb > /dev/null 2>&1; sudo gdb -p $P -batch -ex "thread apply all bt 12" 2>/dev/null | grep "^Thread\|^#" | cut -c1-170 | head -150
kill -9 $P; sleep 2; pkill -f fv.mjs; pkill -9 -f ffmpeg
mapfile -t C < foto/comando.txt; N=${#C[@]}; SAIDA=${C[$((N-1))]}
tenta() { local nome="$1"; shift; for k in 1 2 3; do local t=$(date +%s); timeout -s KILL 60 "$@" > /dev/null 2> erro.log; local c=$?; echo "TESTE $nome #$k: código $c em $(( $(date +%s) - t ))s, $(tr '\r' '\n' < erro.log | grep -o 'frame= *[0-9]*' | tail -1)"; done; }
troca() { sed "$1" "$F" > foto/novo.filtro; local -n R=$2; R=("${C[@]}"); for i in "${!R[@]}"; do [ "${R[$i]}" = "$F" ] && R[$i]=foto/novo.filtro; done; }
tenta "igual" "${C[@]}"
troca "s/tpad=stop=-1/tpad=stop=9000/g" A; tenta "tpad com fim" "${A[@]}"
B=(); for a in "${C[@]}"; do [ "$a" = "-i" ] && B+=("-thread_queue_size" "512"); B+=("$a"); done; tenta "fila de 512" "${B[@]}"
B=(); pula=0; for a in "${C[@]}"; do case "$a" in -filter_threads|-filter_complex_threads) pula=1; continue;; esac; [ $pula = 1 ] && { pula=0; continue; }; B+=("$a"); done; tenta "filtros com threads livres" "${B[@]}"
troca "s/,tpad=stop=-1:stop_mode=clone//g" A; tenta "sem tpad" "${A[@]}"
