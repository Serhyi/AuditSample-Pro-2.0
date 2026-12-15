# Випуск релізу AuditSample Pro (Windows, з підписом)

Покрокова інструкція для збірки підписаного релізу. Підпис виконує electron-builder під час збірки сертифікатом Certum (хмарний ключ SimplySign). Підписуються всі виконувані файли: застосунок у `win-unpacked`, деінсталятор NSIS, інсталятор і portable-версія.

> Готові `.exe` **не підписуються вручну** після збірки: так застосунок усередині інсталятора залишається непідписаним.

---

## Одноразові передумови

- Node.js ≥ 18, залежності встановлено (`npm ci`).
- Windows SDK із signtool. Шлях задано в `scripts/release-win.ps1` (змінна `$SignTool`).
- SimplySign Desktop встановлено, сертифікат *Marinchenko and Partners Audit Firm LLC* видно в списку.

---

## Перед кожним релізом

### 1. Змінити номер версії

Версія потрапляє в назви файлів, і скрипт перевірки шукає `.exe` саме за нею. Права адміністратора не потрібні.

```powershell
cd D:\MY_PROJECTS\AuditSample-Pro-2.0
npm version patch --no-git-tag-version
```

`patch`: 2.0.3 → 2.0.4. Для нової функціональності `minor` (→ 2.1.0), для великих змін `major`. Або вручну змінити `"version"` у `package.json`.

### 2. Закомітити

```powershell
git add -A
git commit -m "Release 2.0.4"
git push
```

### 3. Перевірити код (рекомендовано)

```powershell
npm run typecheck
npm run lint
npx vitest run
```

Якщо перевірка падає, спершу виправити помилки.

---

## Збірка з підписом

### 4. Підключити SimplySign Desktop

Значок у треї → правою кнопкою → **Connect** → токен з мобільного застосунку. У списку сертифікатів має бути *Marinchenko and Partners Audit Firm LLC*.

### 5. Відкрити PowerShell від адміністратора

Пуск → `PowerShell` → правою кнопкою → **Запуск від імені адміністратора**.

> У звичайній консолі signtool **зависає** на зверненні до ключа SimplySign. Скрипт релізу перевіряє права і зупиняється з помилкою, якщо їх немає.

> **Не з термінала VS Code.** Він має ті самі права, що й VS Code, тобто зазвичай без адміністратора. Запускати весь VS Code від адміністратора не варто: тоді з цими правами працюють і всі розширення. Код редагувати у VS Code, реліз збирати в окремому вікні PowerShell.

> **Не `npm run dist` напряму.** Без скрипта electron-builder підписує signtool зі свого кешу, а не тим, що задано в скрипті, і ніхто не перевіряє підписи. Тому на Windows `npm run dist` відмовляється стартувати, якщо його запустив не `release:win` (`scripts/check-release-env.cjs`).

### 6. Запустити збірку

```powershell
cd D:\MY_PROJECTS\AuditSample-Pro-2.0
git pull
npm ci              # лише якщо змінювалися залежності
npm run release:win
```

Скрипт `scripts/release-win.ps1`:

1. перевіряє права адміністратора;
2. перевіряє сертифікат: наявність, приватний ключ, строк дії (попередження за 30 днів);
3. видаляє з `release\` файли поточної версії (`win-unpacked`, `* <версія>.exe`, `.blockmap`); інсталятори інших версій залишаються. Якщо файл зайнятий іншим процесом, скрипт зупиняється до збірки й називає цей файл;
4. прибирає змінні `CSC_*`, задає `SIGNTOOL_PATH` і позначку `AUDITSAMPLE_RELEASE`, без якої `npm run dist` не стартує;
5. запускає `npm run dist`;
6. перевіряє кожен `.exe` поточної версії: статус підпису, відбиток, наявність позначки часу.

Кожен підпис іде через хмару, тому збірка триває кілька хвилин.

### 7. Перевірити результат

Наприкінці має бути:

```
[OK  ] AuditSample Pro.exe                 status=Valid  timestamp=True
[OK  ] AuditSample Pro 2.0.4.exe           status=Valid  timestamp=True
[OK  ] AuditSample Pro Setup 2.0.4.exe     status=Valid  timestamp=True

Release 2.0.4 signed and verified.
```

Якщо хоча б один файл позначено `[FAIL]`, збірку **не поширювати**. Див. розділ «Якщо щось пішло не так».

---

## Поширення

### 8. Які файли віддавати

З папки `release\`:

| Файл | Призначення |
|---|---|
| `AuditSample Pro Setup <версія>.exe` | звичайне встановлення (рекомендовано) |
| `AuditSample Pro <версія>.exe` | portable, без встановлення |

`win-unpacked` та інші службові файли не поширювати.

### 9. Позначити версію в git

```powershell
git tag v2.0.4
git push origin v2.0.4
```

Тег прив'язує версію до конкретного стану коду, щоб будь-яку видану клієнту збірку можна було відтворити.

---

## Якщо щось пішло не так

| Симптом | Причина і дія |
|---|---|
| `Run this script from PowerShell as Administrator` | Консоль без прав адміністратора (зокрема термінал VS Code). Див. крок 5 |
| `Signed Windows build refused: not started by scripts/release-win.ps1` | Запущено `npm run dist` напряму. Запускати `npm run release:win` (кроки 4–6) |
| `Cannot remove '…': … being used by another process` | Файл попередньої збірки цієї версії відкритий: запущений застосунок чи інсталятор, вікно Провідника з панеллю перегляду. Закрити й запустити знову. Хто тримає файл: «Монітор ресурсів» → «ЦП» → «Пов'язані дескриптори» → пошук `AuditSample` |
| `Attempt to code sign failed … The file is being used by another process` | Щойно створений файл сканує антивірус. electron-builder сам повторює спробу двічі з інтервалом 15 с; якщо наприкінці є `signed and verified`, збірка придатна. Якщо всі спроби невдалі, можна додати `release\` до винятків Defender (від адміністратора): `Add-MpPreference -ExclusionPath "D:\MY_PROJECTS\AuditSample-Pro-2.0\release"`. Файли в цій теці тоді не скануються; якщо політика фірми це забороняє, повторити збірку пізніше |
| `Certificate … not found` / `Private key not available` | SimplySign відключився. Перепідключити (крок 4) і запустити знову |
| Збірка зависла на підписі | Прострочена сесія SimplySign: Disconnect → Connect з новим токеном. Перевірити, чи немає вікна SimplySign за іншими вікнами |
| `App is not signed and "forceCodeSigning" is set to true` | Підпис не вдався. Шукати вище в лозі помилку signtool |
| Помилка timestamp / `time.certum.pl` | Немає зв'язку з сервером позначок часу (VPN, фаєрвол, антивірус). Перевірка: `Test-NetConnection time.certum.pl -Port 80` |
| `signtool not found` | Після оновлення Windows SDK змінилася папка версії. `dir "C:\Program Files (x86)\Windows Kits\10\bin"` і виправити `$SignTool` у `scripts/release-win.ps1` |
| `[FAIL]` з `timestamp=False` | Підпис без позначки часу стане недійсним після закінчення строку сертифіката. Перезібрати |
| `npm ci` «зависає» | Найчастіше йде завантаження Electron (~100 МБ) у postinstall без виводу, або `node_modules` заблоковано запущеним застосунком / VS Code / антивірусом. Закрити їх і запустити `npm ci --foreground-scripts --loglevel=http`, щоб бачити, на чому зупинка |
| `'vite' is not recognized` / `Build tool '…' not found` | Не встановлено залежності (зокрема devDependencies). Виконати `npm ci`. Якщо не допомогло: `npm config get omit` має бути порожнім, а `$env:NODE_ENV` не `production` |
| `npm run dist` падає на машині без сертифіката | Так задумано (`forceCodeSigning: true`). Для розробки: `npm run electron:dev` |

---

## Продовження сертифіката

Поточний сертифікат чинний **до 19.06.2027**. Новий сертифікат матиме **інший відбиток**. Його треба замінити у двох місцях:

1. `package.json` → `build.win.signtoolOptions.certificateSha1`
2. `scripts/release-win.ps1` → `$Thumbprint`

Новий відбиток:

```powershell
Get-ChildItem Cert:\CurrentUser\My -CodeSigningCert | Format-List Subject, Thumbprint, NotAfter
```

Якщо змінилася назва компанії в сертифікаті, оновити також `publisherName` у `package.json`.

Релізи, підписані до закінчення строку сертифіката, залишаються чинними й після нього завдяки позначці часу.
