# קיצור דרך ללוח הבקרה

המתקין מיועד ל-Windows ‏64-bit ואינו דורש התקנת .NET במחשב היעד. הוא יוצר קיצור דרך בשולחן העבודה, שומר את האייקון בנתונים המקומיים של המשתמש ופותח את האתר בדפדפן ברירת המחדל. הרצה חוזרת מעדכנת את קיצור הדרך הקיים.

כדי לבנות קובץ עצמאי יחיד, התקינו את .NET 10 SDK והריצו משורש הפרויקט:

```powershell
dotnet publish installer\AtgareiHaatidShortcut.csproj -c Release
```

הקובץ `installer\bin\Release\net10.0-windows\win-x64\publish\AtgareiHaatidShortcut.exe` מוכן לאריזה ב-ZIP.

ברירת המחדל היא כתובת האתר. כדי להשתמש בקישור הצטרפות, אפשר לשנות את `DEFAULT_JOIN_URL` ב-`Program.cs` לפני הפרסום, או להעביר אותו בזמן ההרצה:

```powershell
.\AtgareiHaatidShortcut.exe --url="https://example.com/join#example"
```

קישור ההצטרפות נשמר במלואו בקיצור הדרך; יש לשתף את הקיצור והמתקין בהתאם לרגישות הקישור.
