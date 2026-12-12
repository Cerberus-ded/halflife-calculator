#!/usr/bin/env bash
# Установщик для Windows (NSIS): halflife-calc-X.Y-setup.exe — Program Files, ярлыки, файлы .hlc,
# удаление в «Параметры → Приложения», проверка WebView2.
#
#   bash windows/installer/build.sh <папка с halflife-calc.exe> [папка вывода] [MicrosoftEdgeWebview2Setup.exe]
#
# Нужен NSIS 3 (Ubuntu: apt-get install nsis). Номер версии — из desktop/package.json. Если указан установщик
# WebView2 от Microsoft (или переменная WEBVIEW2_SETUP), он встраивается и запускается, когда WebView2 на компьютере нет.
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$HERE/../.." && pwd)"
SRC_DIR="${1:?Укажите папку с halflife-calc.exe}"
OUT="${2:-$SRC_DIR}"
WV2="${3:-${WEBVIEW2_SETUP:-}}"
[ -f "$SRC_DIR/halflife-calc.exe" ] || { echo "Нет $SRC_DIR/halflife-calc.exe (сначала bash windows/build.sh)" >&2; exit 1; }
command -v makensis >/dev/null || { echo "Нет makensis: apt-get install nsis" >&2; exit 1; }
FULL="$(sed -n 's/^ *"version": *"\([0-9][0-9.]*\)".*/\1/p' "$ROOT/desktop/package.json" | head -1)"
SHORT="${FULL%.0}"
mkdir -p "$OUT"; OUT="$(cd "$OUT" && pwd)"

STAGE="$(mktemp -d)"
trap 'rm -rf "$STAGE"' EXIT
cp "$SRC_DIR/halflife-calc.exe" "$STAGE/"
cp "$ROOT/desktop/icon.ico" "$STAGE/icon.ico"
# «Прочтите.txt» в папке программы (Windows-переводы строк, UTF-8 с BOM — Блокнот откроет без кракозябр)
{
  printf '\xef\xbb\xbf'
  sed 's/$/\r/' <<TXT
Калькулятор радиоактивного распада $SHORT

Запуск: меню «Пуск» → «Калькулятор радиоактивного распада» (или ярлык на рабочем столе).
Файлы расчёта .hlc открываются двойным щелчком.

Программа работает без интернета. В сеть она обращается только по команде
«Данные → Обновить данные IAEA» и только к сайту IAEA (www-nds.iaea.org) по защищённому соединению;
загруженные данные проверяются перед применением.

Черновики, недавние расчёты и настройки хранятся в папке %LOCALAPPDATA%\\HalflifeCalc.
Удаление: «Параметры → Приложения → Калькулятор радиоактивного распада → Удалить».

Исходный код и все версии: https://github.com/Cerberus-ded/halflife-calculator
Проверка подлинности файлов выпуска: SHA256SUMS.txt в релизе на GitHub.
TXT
} > "$STAGE/readme.txt"

ARGS=(-V2 -INPUTCHARSET UTF8 "-DVERSION=$SHORT" "-DSRC=$STAGE" "-DOUTFILE=$OUT/halflife-calc-$SHORT-setup.exe")
if [ -n "$WV2" ]; then
  [ -f "$WV2" ] || { echo "Нет файла $WV2" >&2; exit 1; }
  cp "$WV2" "$STAGE/MicrosoftEdgeWebview2Setup.exe"
  ARGS+=("-DWEBVIEW2=$STAGE/MicrosoftEdgeWebview2Setup.exe")
fi
makensis "${ARGS[@]}" "$HERE/halflife-calc.nsi"
F="$OUT/halflife-calc-$SHORT-setup.exe"
echo "  установщик: $F ($(( $(stat -c %s "$F") / 1024 )) КБ, версия $SHORT${WV2:+, с установщиком WebView2})"
