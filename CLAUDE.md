# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## כללי עבודה

- לענות תמיד בעברית פשוטה.
- המערכת באוויר ומשמשת לקוח אמיתי. לפני כל שינוי: להציג תוכנית ולחכות לאישור.
- לעולם לא לשים נתונים רגישים (מחירים, מיילים, שמות קבלנים) בקבצים שמתפרסמים באתר. הם נכנסים רק ל-Firestore.
- `firestore.rules` במאגר הוא עותק לדוגמה עם מיילים לא אמיתיים. אסור להדביק אותו כמו שהוא ב-Firebase, זה יחסום את כל המשתמשים. שינוי בחוקים נכנס לתוקף רק כשמפרסמים בקונסול (Firestore ← Rules ← Publish), עם רשימת המיילים האמיתית שנמצאת שם. להזכיר את זה בכל פעם שהקובץ משתנה.
- לא לדחוף ל-GitHub (push) בלי אישור מפורש.
- בסוף כל שינוי: לפרט מה לבדוק באתר כדי לוודא שהכול עובד.

## הרצה ופרסום

- אין build, אין lint ואין בדיקות אוטומטיות. האתר הוא HTML/CSS/JS רגיל, וספריות Firebase נטענות ישירות מ-gstatic (גרסה 10.12.2).
- להרצה מקומית מספיק כל שרת קבצים סטטי שמוגש מתיקיית הפרויקט (localhost מורשה כברירת מחדל ב-Firebase Auth). לפתוח את index.html ישירות מהדיסק לא יעבוד, כי app.js הוא module.
- פרסום: push ל-main ← GitHub Pages בונה עם Jekyll ומפרסם את כל המאגר. כל קובץ חדש שלא שייך לאתר חייב להיכנס לרשימת `exclude` ב-`_config.yml`, אחרת הוא יהיה נגיש לכולם.
- ההתראות: `.github/workflows/notify.yml` מריץ את `notify.mjs` כל 15 דקות, עם הסוד `FIREBASE_SERVICE_ACCOUNT`. הרצה ידנית (workflow_dispatch) עם force=true שולחת התראת בדיקה לכל המכשירים. notify.mjs משתמש ב-Admin SDK ולכן עוקף את חוקי האבטחה.

## ארכיטקטורה

- **app.js** הוא כל האתר. יש בו אובייקט state גלובלי אחד (`S`). מאזיני `onSnapshot` לכל אוסף מעדכנים אותו, ו-`render()` בונה מחדש את ה-HTML. כל הלחיצות עוברות דרך `data-act` לפונקציה `handle()`. כל טקסט של משתמש חייב לעבור דרך `esc()`.
- עורך הפגישות מוגן מרינדור מחדש בזמן עריכה (`render()` חוזר מיד אם `S.mEdit` פעיל), ושומר לבד אחרי שנייה (`mSchedule`/`mSave`).
- **הקשר בין אנשים לנתונים הוא לפי שם:** שדות `owners` ו-`remindTo` מחזיקים שמות מהצוות (או 'כולם'). המיפוי שם↔מייל↔טלפון נמצא ב-`settings/main.team`. שינוי שם של איש צוות מנתק אותו מהמשימות שלו. גם המכשירים (`tokens/{fcmToken}`) משויכים לפי `name`.
- **משימות פרטיות:** החוקים חוסמים קריאה של משימה פרטית של מישהו אחר, ולכן app.js קורא משימות בשתי שאילתות (`private == false` ו-`ownerUid == uid`) וממזג אותן. כל שאילתה חדשה על `items` חייבת להתאים לחוקים, אחרת היא תיכשל כולה.
- **אוספים ב-Firestore:** `items` (kind: task/info/ongoing; `remindAt` בפורמט `YYYY-MM-DDTHH:MM` בשעון ישראל + `reminderSent`), `projects`, `subs` (stage מ-1- עד 4), `updates` (פיד העדכונים, וגם מקור להתראות "עדכון חדש"), `meetings`, `settings/main` (team, lastDigest, lastPushAt, lastMeetingAt), `tokens`.
- הגדרות Firebase מופיעות פעמיים: ב-`firebase-config.js` וב-`firebase-messaging-sw.js` (קוד הרקע לא יכול לייבא module). צריך לשנות את שתיהן יחד, כולל גרסת ה-SDK.
- רשימת המיילים המורשים כתובה ישירות בחוקים שמפורסמים ב-Firebase, ולא במאגר.
- `seed.js` ריק בכוונה. לא להכניס אליו נתונים.
