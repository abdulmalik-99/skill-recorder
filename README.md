# Skill Recorder

**Teach Claude any website in one recording.**
Browse a site once in Chrome, click Export, and get a single `.skill` file that
Claude can use to repeat the workflow for you — with new inputs, without
clicking through the pages again.

[العربية](#بالعربي) · [How it works](#how-it-works) · [Install](#install) · [Use](#use)

---

## How it works

1. **Record.** Open the site, press **Start** in the side panel, and use the
   site normally: search, filter, open results. The extension records the
   site's own API requests and their responses (through Chrome's debugger
   protocol), plus your clicks and typed values.
2. **Export.** Press **Stop**, then **Export**. You get one file, e.g.
   `aqar.skill` (a zip), containing:
   | File | What |
   |---|---|
   | `SKILL.md` | The timeline of what you did, the key endpoints, and instructions for Claude |
   | `recording.json` | The cleaned requests and responses |
   | `replay.mjs` | Resend any recorded request with new values (`node replay.mjs r12 --set city=Riyadh`) |
3. **Give it to Claude.** Upload it as a skill (or attach it to a chat) and ask
   in plain words: *"find rentals in Al-Malqa under 60k"*. Claude maps your
   request onto the recorded API calls and runs them.

No narration and no naming needed: the skill is named after the site, and
Claude works out the intent from what you clicked and typed.

### Where the requests run

Claude's sandbox often can't reach arbitrary sites (they return 403). So the
skill tells Claude to **prefer the browser**: open the site in a tab (Claude in
Chrome or the built-in browser) and run the requests from inside the page,
from your own machine and session. If Claude has code execution with network
access instead, it uses `replay.mjs`.

### Privacy

Before export the extension removes cookies, `Authorization` and CSRF/API-key
headers, token/session/password query and body fields, and password inputs. It
also drops tracking and ad traffic (Google Analytics, Facebook, Hotjar, …),
images, scripts and styles. Responses can still contain personal data shown on
the page — review the file before sharing it publicly.

## Install

1. Download this repo (**Code → Download ZIP**) and unzip it, or
   `git clone https://github.com/abdulmalik-99/skill-recorder`.
2. Open `chrome://extensions` and turn on **Developer mode**.
3. Click **Load unpacked** and select the `skill-recorder` folder.
4. Pin the extension so its icon is in the toolbar.

Works in Chrome, Edge, Brave and other Chromium browsers (Manifest V3).

## Use

1. Open the site you want to teach, in the current tab.
2. Click the extension icon → the side panel opens → **Start**.
   Chrome shows a bar saying an extension is debugging the browser; that's
   expected while recording.
3. Do the task end to end on the site.
4. **Stop** → **Export**. The `.skill` file lands in your Downloads.
5. Give it to Claude:
   - **Claude app:** upload it as a skill in Settings (if your plan allows
     skills), or attach it to a chat and ask.
   - **Claude Code:** unzip it into `~/.claude/skills/`, then ask.

Tip: record one clean run of the task. Short, focused recordings give better
skills than long sessions with many unrelated pages.

## Limits

- Sites that sign every request (rotating signatures, anti-bot tokens) may
  need the browser path, and some may not replay at all.
- Only `fetch`/XHR and page documents are kept; WebSocket traffic isn't.
- Response bodies are capped at 60 KB each.

---

## بالعربي

**علّم Claude أي موقع بتسجيل واحد.**
تتصفح الموقع مرة وحدة في كروم، تضغط تصدير، ويطلع لك ملف `.skill` واحد تعطيه
Claude، فيعيد نفس الشغلة لك بقيم جديدة بدون ما يفتح الصفحات ويضغط عليها.

### التثبيت

1. نزّل المستودع (**Code ← Download ZIP**) وفك الضغط.
2. افتح `chrome://extensions` وفعّل **Developer mode**.
3. اضغط **Load unpacked** واختر مجلد `skill-recorder`.

### الاستخدام

1. افتح الموقع في التبويب الحالي، مثلاً عقار.
2. اضغط أيقونة الإكستنشن ← **ابدأ التسجيل**.
3. سوِّ الشغلة كاملة: بحث، فلاتر، فتح نتائج.
4. **أوقف** ← **صدّر**، وينزل لك الملف في Downloads.
5. ارفعه في Claude كسكل أو أرفقه في المحادثة، واطلب عادي:
   «عطني شقق إيجار في الملقا تحت 60 ألف».

ما تحتاج تكتب اسم ولا شرح. الاسم يطلع من اسم الموقع، وClaude يفهم وش كنت
تسوي من ضغطاتك والكلام اللي كتبته.

الإكستنشن يحذف الكوكيز والتوكنات وكلمات المرور قبل التصدير، ويتجاهل طلبات
التتبّع والإعلانات. بس الردود ممكن يكون فيها بيانات شخصية ظاهرة في الصفحة،
فراجع الملف قبل ما تشاركه.

## License

MIT
