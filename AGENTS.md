# AGENTS.md — הנחיות עבודה לסוכני קוד (לוח בקרה פדגוגי)

## 1. מבנה וטכנולוגיה
- **ללא Bundler או Build:** אפליקציית SPA ב-Vanilla JS / HTML / CSS (עברית, RTL) שנטענת ישירות דרך תגיות `<script>` ו-`<link>` ב-`index.html` (ופורטל ההתאמות העצמאי ב-`accommodations.html`), מתארחת ב-GitHub Pages.
- **ענן ואחסון:** Firebase Auth + Cloud Firestore (לפי `firestore.rules`), עם מטמון מקומי ב-IndexedDB ו-`localStorage`.
- **מפת קבצי המפתח:**
  - `index.html` — שלד האפליקציה, סיידבר ראשי, פאנלים וגרסאות קאש (`?v=...`).
  - `css/style.css` — סגנונות האפליקציה (לצד `accommodationsPortal.css`, `homeroomMobile.css`, `transfers.css`).
  - `js/app.js` — אתחול, ניהול `App.state`, ניתוב לשוניות (`showTab`) וסינון גלובלי.
  - `js/config.js`, `js/storage.js`, `js/syncMerge.js` — כללי מחזור, אחסון מקומי (`Store`) וסנכרון ענן (`CloudSync`).
  - **מנועי חישוב:** `js/bagrutEngine.js`, `js/bagrutFacts.js`, `js/bagrutPolicies.js`, `js/bagrutAdvisor.js`, `js/groupAnalyzer.js`, `js/signalEngine.js`, `js/accommodationsEngine.js`, `js/tracking.js`.
  - **תצוגות מרכזיות (`js/views/`):** `trackingView.js` (משרת הן את `סדין שכבתי` [`tracking`] והן את `מיפוי מקצוע לבגרות` [`bagrutPrep`]), `groupDeskView.js` (`שולחן קבוצות`), `bagrutView.js`, `groupsView.js`, `sadinView.js`, `overviewView.js`, `profileView.js`, `rulesView.js`, `transferView.js`, `homeroomAuditView.js`, `accommodationsView.js`, `importView.js`.
  - `tests/` — 8 חבילות בדיקות Node (`tests/*.test.cjs`) ובדיקות דפדפן (`tests/tracking.html`, `tests/cross-views-invariants.html` ועוד).

## 2. גדרות בטיחות ("אל תיגע בלי אישור מפורש")
- **אין לשנות** את `js/storage.js`, `firestore.rules`, או את לוגיקת/אינווריאנטי חישובי הזכאות והציונים (`bagrutEngine.js`, `bagrutPolicies.js`, `bagrutFacts.js`, `signalEngine.js`) אלא אם המשתמש ביקש זאת במפורש בפרומפט.
- **תאימות בדיקות:** שמור תמיד על תאימות מלאה של `tests/tracking.html` (שרץ מחוץ למעטפת `body.tracking-workspace` ונטען ללא `#sidebar`) ושל `tests/cross-views-invariants.html`. אל תשנה את מבנה ה-HTML הפנימי של `SadinView.subjectCell` / `SadinView.overallCell` ללא צורך מפורש.
- **פרטיות:** אין לכלול קובצי Excel, נתוני תלמידים או מפתחות סודיים ב-commits או ב-`project_bundle.txt`.

## 3. חוקי בית ומוקשים שלמדנו (חובה לכבד)
- **אנימציות ומחשבי Windows:** לעולם אל תבטל אנימציות מרחב עבודה (`groupDesk`, `tracking-workspace`) באמצעות `prefers-reduced-motion: reduce` ב-CSS או ב-JS — מחשבי Windows בבית הספר מדווחים `reduce` כברירת מחדל. להרצה סינכרונית ומהירה בבדיקות Node, זהה סביבת בדיקה לפי היעדר `window.requestAnimationFrame` (ולא לפי `matchMedia`).
- **כניסה ללא הבזק וקפיצה:** החזק מצב התחלה נסתר סינכרונית (`tracking-workspace-prep` / `gd-studio-prep`) לפני הציור הראשון, המתן להתייצבות `requestFullscreen()` (`afterFullscreenSettle`) + שני `requestAnimationFrame`, נטרל היסט `translateY` ב-`fitViewport()`, ורק אז הפעל את הפייד האיטי (`900ms` ב-`tracking-workspace`).
- **Fullscreen:** הפעל `requestFullscreen()` אך ורק בכניסה ראשונה ללשונית מרחב עבודה מתוך לשונית רגילה — לעולם לא בתוך `render()` חוזר (סינון, מיון, מעבר תתי-טאבים או החלפת מקצוע/רמה/קבוצה). ביציאה, השלם את דעיכת היציאה (`480ms`) לפני קריאה ל-`exitFullscreen()`.
- **יציבות UI ו-RTL:**
  - אפס תזוזה של כפתורי פילטרים תחת העכבר (`box-sizing: border-box`, `font-variant-numeric: tabular-nums`, איזון `padding-inline` במצב `[aria-pressed="true"]` עם `✓`, ומיקום מונה `מוצגים X מתוך Y` לכיוון החלל הפנוי בלבד).
  - במרחבי עבודה (`body.tracking-workspace`), שמור גובה טבלה מלא וקבוע (`height` זהה ל-`max-height`, `min-height: 280px`) מעל רקע משטח רגוע `#f1f5f9`, גם ב-0 תוצאות (עם הודעת ריק נעוצה ב-RTL) או במעט שורות.
  - שמור על מיקרו-קופי בעברית טבעית, קצרה וברורה לצוות חינוכי — ללא ז'רגון טכני או עומס מילולי.
- **מלכודות DOM / VM:** אל תשים `data-tracking-mode` על קונטיינר עוטף (מתנגש בהאצלת אירועים), אל תשים `role="status"` על מונה פילטרים (שובר בחירת הודעת מצב ב-`tests/tracking.html`), והגן על `clearTimeout` / `requestAnimationFrame` בבדיקות `vm`.

## 4. טקס סיום (Definition of Done)
1. **Cache-Busting:** בכל שינוי בקובץ JS או CSS, עדכן את פרמטר `?v=...` התואם ב-`index.html` (וב-`accommodations.html` אם שונו נכסי הפורטל).
2. **בדיקות תחביר ויחידה:** הרץ `node --check <file>` על כל קובץ JS שנערך, והרץ את כל 8 קובצי `tests/*.test.cjs` — ודא שכולם עוברים ב-exit code 0.
3. **בדיקת נקיון לפני Push:** ודא ב-`git status` ו-`git diff --stat` שרק הקבצים המבוקשים השתנו; לעולם אל תדחוף שינויים שבורים ל-`main`.
