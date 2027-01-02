# dot-claude

個人 Claude Code 設定：一份常駐規則、少數幾個 skill、兩個 hook、一個清理腳本和設定範例。沒有同步工具，更新只要 `git pull`。

```text
dot-claude/
├── CLAUDE.md              共用的常駐規則
├── skills/                共用的 skill
├── hooks/                 強制檢查的規則和測試
├── scripts/               agent 執行的固定流程和測試
├── settings.example.json  設定範例，手動抄到各台電腦
└── README.md
```

## 什麼放哪裡

| 內容 | 位置 |
| --- | --- |
| 自己定、每台都適用的規則 | 這個 repo 的 `CLAUDE.md` |
| 能明確判斷對錯、誤擋很少的規則 | `hooks/`，不在 `CLAUDE.md` 重複寫 |
| 只適用某台電腦的規則，包括公司規則 | 那台電腦的 `~/.claude/CLAUDE.md` |
| 專案的知識和慣例 | 該專案自己的 `CLAUDE.md` 或文件 |
| Claude 自動記下的內容 | 留在各台電腦的 `~/.claude`，不進 git |

公司的內容不要寫進這個 repo。

## 手動執行的 skill

| 指令 | 用途 |
| --- | --- |
| `/correct` | 找出 agent 在某個 repository 重複犯的錯，改用型別、lint 或測試擋下 |
| `/reframe <描述>` | 替正在做的東西找出專業術語，附來源並重寫描述 |

## Hooks

| 檔案 | 檢查 |
| --- | --- |
| `git-commit.mjs` | 擋下 `git commit --no-verify` 和 `-n`；擋下在預設分支上 commit |
| `agent-model.mjs` | 委派沒指定 `model`，或非 Haiku 沒指定 `effort` 就擋下；指定 `fable` 或 Sonnet 時先詢問 |

需要 Node.js，而且 Claude Code 的 `PATH` 找得到 `node`；找不到時 hook 不會生效，指令照常執行。修改後執行測試：

```bash
node --test hooks/hooks.test.mjs scripts/cleanup-merged.test.mjs
```

預設分支的檢查會放行新 repo 的第一個 commit、進行中的 merge，以及系統暫存目錄裡的 repo。要讓某個 repo 直接 commit 到預設分支，在該 repo 執行 `git config dot-claude.allowDefaultBranchCommits true`。

Hook 只防習慣性的錯誤，不檢查 git alias、腳本檔內容或 `core.hooksPath` 覆寫。

## 清理腳本

`scripts/cleanup-merged.mjs <branch> [--into <target>]` 確認分支內容都已進入目標分支（包含 squash merge），再刪除它的 worktree、本機分支和 `origin` 上的分支。內容沒有完全 merge、worktree 被鎖定，或 worktree 裡有未提交或無法重建的檔案（例如 `.env`）時，不刪除並列出原因。

## 安裝

原本用 `dot-agents` 的電腦，從此不要再執行 `dot-agents sync`，否則會覆寫 `~/.claude/CLAUDE.md`。

1. 把 repo 放在 `~/dot-claude`。
2. 備份舊的規則和同名 skill，再接上新的：

   ```bash
   backup=~/.claude/backup-$(date +%Y%m%d-%H%M%S)
   mkdir -p "$backup/skills" ~/.claude/skills
   if [ -e ~/.claude/CLAUDE.md ]; then mv ~/.claude/CLAUDE.md "$backup/"; fi
   echo '@~/dot-claude/CLAUDE.md' > ~/.claude/CLAUDE.md
   for dir in ~/dot-claude/skills/*/; do
     name=$(basename "$dir")
     if [ -e ~/.claude/skills/"$name" ] || [ -L ~/.claude/skills/"$name" ]; then
       mv ~/.claude/skills/"$name" "$backup/skills/"
     fi
     ln -s ~/dot-claude/skills/"$name" ~/.claude/skills/"$name"
   done
   ```

3. 這台電腦專用的規則，接著寫在 `~/.claude/CLAUDE.md` 的 `@` 那一行下面。
4. 把 `settings.example.json` 裡需要的項目（包含 `hooks`）抄進 `~/.claude/settings.json`。不要整份覆蓋，也不要用 symlink，因為 Claude Code 會把執行時的改動寫回這個檔案。
5. 開新的 session，用 `/memory` 確認規則有載入，用 `/skills` 確認 skill 有出現。

以前由 `dot-agents` 安裝、這裡沒有收的 skill 會留在 `~/.claude/skills/`，不需要的自行移除。

## 更新

在 `~/dot-claude` 執行 `git pull`，新開的 session 就會讀到新規則。新增 skill 時，只替那個 skill 建 symlink：

```bash
ln -s ~/dot-claude/skills/<name> ~/.claude/skills/<name>
```
