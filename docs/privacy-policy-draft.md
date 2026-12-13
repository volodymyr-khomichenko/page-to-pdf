# Page to AI privacy policy update draft

Update the existing **Page to PDF** section to **Page to AI — Full Page Screenshot & PDF**. Keep the existing section ID `page-to-pdf` so policy links in earlier and current builds continue to resolve. This draft describes the extension. The owner’s general website policy remains the source for website-specific disclosures.

The Cloud network blocked access to the external policy page during development. The current policy wording and anchor need a live review by the release owner before publication.

## English text

Page to AI — Full Page Screenshot & PDF captures a page you already have open when you choose a capture mode or use the full-page shortcut. Its `activeTab` permission provides temporary access to that tab. Visible Area uses Chrome’s viewport capture at the current scroll position. The `debugger` permission lets Full Page scroll, capture, and stitch the page when needed. The extension processes the screenshot on your device and never automatically sends screenshots to a server, website, or AI assistant. It requires neither an account nor an AI API key.

The extension stores up to five recent successful originals in IndexedDB in your Chrome profile, along with the screenshot title, dimensions, and date. The page address is excluded. A new successful capture replaces the oldest when the limit is reached. A failed capture stores a short error code separately. Use **Delete** in the result tab to remove the stored capture. Removing a stored capture leaves clipboard copies and downloaded files under your control.

Crop, Redact, and Zoom & Fit run locally. Applied redactions replace selected pixels in the working image. PNG and PDF exports and clipboard copies use the current working image. The unedited original stays in the browser until deleted or replaced. The result tab asks for confirmation before showing the original after applied redactions. You choose whether and where to share an exported copy.

## Український текст

Page to AI — Full Page Screenshot & PDF знімає відкриту вебсторінку, коли ви вибираєте режим зйомки або використовуєте скорочення для зйомки всієї сторінки. Дозвіл `activeTab` надає тимчасовий доступ до вкладки. Режим «Видима область» знімає те, що видно у вкладці, без прокручування. Дозвіл `debugger` дає режиму «Уся сторінка» змогу прокручувати, знімати й зшивати сторінку за потреби. Розширення обробляє знімки на вашому пристрої й не надсилає їх автоматично на сервер, вебсайт або в ШІ-асистент. Обліковий запис і ключ API не потрібні.

Розширення зберігає в IndexedDB у вашому профілі Chrome до п’яти останніх вдалих оригіналів із назвою, розмірами й датою знімка. Адреса сторінки не зберігається. Після досягнення ліміту новий вдалий знімок замінює найстаріший. Невдала спроба зберігається окремо як короткий код помилки. Кнопка «Видалити» у вкладці результату прибирає збережений знімок. Копії в буфері обміну й завантажені файли залишаються під вашим контролем.

Обрізання, приховування та масштабування відбуваються локально. Приховування замінює вибрані пікселі в робочому зображенні. Експорт у PNG і PDF та копіювання в буфер використовують поточне робоче зображення. Незмінений оригінал зберігається в браузері, доки його не видалять або не замінять. Після приховування вкладка результату просить підтвердити відновлення оригіналу. Ви вирішуєте, чи ділитися копією та куди її надсилати.
