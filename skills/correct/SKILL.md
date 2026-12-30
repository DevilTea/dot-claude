---
name: correct
description: 找出 agent 在這個 repository 重複犯的錯，用架構、型別、lint 或測試讓它無法再發生。
argument-hint: "[範圍或剛才的糾正]"
disable-model-invocation: true
---

# Correct

使用者一再糾正同樣的錯，代表 repository 允許它發生。修改 repository，讓下一個 agent 犯不了。

假設每個 contributor 都是只看得到自己打開的檔案、會照抄最近的範例、走最短可編譯路徑的 agent。

有給範圍或某次糾正時只處理那一部分，否則檢查整個 repository。

## 1. 找出 mistake classes

- 讀近期的 commit、revert、PR review comment、agent 指示檔，以及解釋 workaround 的註解。
- 搜尋 `~/.claude/projects` 裡屬於這個 repository 的 transcript，找使用者的糾正。只讀需要的片段；引用時去掉 secret 和個人資料。
- 同類錯誤出現兩次才算一個 class，每個 class 至少附兩筆 evidence。使用者這次直接指出的糾正，一次就算。
- 沒有符合的 class 就如實回報，不要湊數。

## 2. 選最高的可行層級

1. **架構：** 每個 state 只有一個 owner，每件事只有一種做法；隱藏 internals，讓錯誤的 import 失敗；刪除 agent 會照抄的舊做法和 dead code。
2. **型別或 lint：** 讓 bad state 寫不出來。型別擋不住時加 lint 或 CI check，錯誤訊息要指出該改用哪個檔案、型別或函式。既有違規太多時，只擋新增的。
3. **測試：** 驗證 observable behavior。行為壞了仍會通過，或只改 internals 就失敗的測試，要修正或刪除。
4. **文件或 agent 規則：** 只留給 judgment call，因為略過它不會有任何東西失敗。

跨 repository 的 agent 行為（指令用法、委派、Git 流程）屬於 `~/dot-claude` 的 hook 或腳本，不寫進專案。在別的 repository 執行時，只提出建議，不直接修改 `~/dot-claude`。

## 3. 修正並證明

- 從最常發生的 class 開始，一個 class 一個 commit。
- 涉及 public API、持久資料或大範圍架構變更時，先附上方案詢問使用者。
- 每個 check 都要證明能擋下一筆過去真實的錯誤，而且目前正確的程式碼能通過。
- 本機和 CI 執行同一個指令。
- 例外寫在違規的那一行，附理由；新增例外要使用者同意。

## 4. 整理規則

- 已經被 check 完整取代的文字規則就刪除，不要重複保留。
- 留下的 agent 規則標明由什麼 enforce；沒有的標為 judgment call。
- 同一條文字規則又被違反，代表文字無效，改用更高的層級。

## 回報

每個 class 列出 evidence、選擇的層級、為什麼更高的層級不可行，以及 check 擋下過去錯誤的輸出。沒處理的 class 也要列出。

---

改寫自 [pstack `correct`](https://github.com/cursor/plugins/blob/main/pstack/skills/correct/SKILL.md)（MIT License, Copyright (c) 2026 Lauren Tan）。
