# DocuRAG terminal demo: renders docs/media/terminal-demo.gif
#
# Before recording:
#   1. Start the API in another terminal:  uv run uvicorn docurag.api:app --port 8000
#   2. Make sure documents are indexed (web app's Documents page, or:
#      curl -X POST localhost:8000/ingest -H "X-DocuRAG-Key: $(cat .docurag/api-key)").
#      The questions below are answered by the demo PDFs, e.g. "Physical Activity
#      Guidelines for Americans" (page 56: 150-300 min moderate or 75-150 min vigorous).
#   3. From the repo root:                  vhs docs/demo.tape
#
# Records with Claude by default (needs ANTHROPIC_API_KEY in .env). To record with
# a local model instead, set PROVIDER=ollama MODEL=llama3.2:latest in the setup below.
# Every answer prints the model that produced it, so the demo is labeled either way.

Output docs/media/terminal-demo.gif

Require curl
Require jq

Set Shell "bash"
Set FontSize 17
Set Width 1200
Set Height 720
Set Padding 28
Set Margin 24
Set MarginFill "#4C8760"
Set BorderRadius 12
Set WindowBar Colorful
Set Framerate 20
Set TypingSpeed 35ms
Set WaitTimeout 120s
Set Theme { "name": "DocuRAG", "background": "#131B17", "foreground": "#E3ECE6", "cursor": "#7CBB90", "selection": "#2A3A31", "black": "#1B2620", "red": "#E07A6B", "green": "#7CBB90", "yellow": "#E0A54B", "blue": "#7FA8D9", "magenta": "#C39BD3", "cyan": "#6FC2B8", "white": "#C9D6CE", "brightBlack": "#5C6D64", "brightRed": "#F09584", "brightGreen": "#9AD3AA", "brightYellow": "#F0C070", "brightBlue": "#9DBFE8", "brightMagenta": "#D6B4E2", "brightCyan": "#8ED6CC", "brightWhite": "#F2F7F4" }

# --- hidden setup: a plain prompt and two small helpers around curl ---
Hide
Type `export PS1='> ' API=http://localhost:8000 PROVIDER=anthropic MODEL=claude-sonnet-5 KEY=$(cat .docurag/api-key)` Enter
Type `ask() { curl -s "$API/ask" -H "X-DocuRAG-Key: $KEY" -H 'Content-Type: application/json' -d "$(jq -n --arg q "$1" --arg p "$PROVIDER" --arg m "$MODEL" '{question: $q, provider: $p, model: $m}')" | jq -r '.answer as $a | ([$a | scan("\\[(\\d+)\\]") | .[0] | tonumber] | unique) as $used | "route: \(.route // "search")   model: \(.model)\n\n\($a | gsub("\\*\\*"; ""))\n\n" + ([.citations[] | select(.index as $i | $used | index($i)) | "[\(.index)] \(.label)"] | join("\n"))' | fold -s -w 94; }` Enter
Type `search() { curl -s -G "$API/search" -H "X-DocuRAG-Key: $KEY" --data-urlencode "q=$1" -d "k=${2:-3}" | jq -r '.results[] | "#\(.rank)  distance \(.distance)  \(.source), page \(.page)"'; }` Enter
Type "clear" Enter
Show

# --- 1. is it up? ---
Type "# Is the API up, and is anything indexed?" Enter
Type "curl -s localhost:8000/health | jq" Enter
Wait />\s*$/
Sleep 2s

# --- 2. small talk skips the search ---
Type "# Small talk is answered without searching your documents" Enter
Type `ask "Hi there!"` Enter
Wait />\s*$/
Sleep 5s

Hide
Type "clear" Enter
Show

# --- 3. a real question: cited answer ---
Type "# A real question: retrieve passages, then answer with citations" Enter
Type `ask "How much physical activity do adults need each week?"` Enter
Wait />\s*$/
Sleep 7s

Hide
Type "clear" Enter
Show

# --- 4. what did retrieval find? ---
Type "# What did retrieval find? Ranked passages, lower distance = closer" Enter
Type `search "weekly aerobic activity for adults" 3` Enter
Wait />\s*$/
Sleep 5s
