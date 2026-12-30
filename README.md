# Waymark

Two small apps in one repository:

- **`index.html`**, the sending app. Type a title, tap **Share my location**, and the phone's current position is encrypted and saved to this repository.
- **`view.html`**, the view page. Enter the encryption password to read the locations and open them in Maps.

## Setup

### 1. Put the files on GitHub

1. Create a new **public** repository on your own account, for example `waymark`.
2. Choose **Add file > Upload files** and upload all the files from this folder. They must sit at the top level, not inside a folder.
3. Open **Settings > Pages**. Under **Branch**, pick `main` and `/ (root)`, then **Save**.

After a minute or two the apps are at:

- `https://USERNAME.github.io/waymark/index.html` for sending
- `https://USERNAME.github.io/waymark/view.html` for viewing

### 2. Create the access token

Do this on the account that owns the repository. Fine-grained tokens don't work for collaborators on someone else's repository.

1. Open your GitHub **Settings > Developer settings > Personal access tokens > Fine-grained tokens > Generate new token**.
2. **Expiration:** pick a date. Sending stops on that day until you enter a new token.
3. **Repository access:** *Only select repositories*, and pick this one.
4. **Permissions:** under repository permissions, set **Contents** to **Read and write**. Nothing else is needed.
5. Generate the token and copy it. GitHub shows it only once.

### 3. Set up the sending phone

1. Open the `index.html` address on that phone.
2. Install it.
   - **iPhone:** in Safari, tap Share, then **Add to Home Screen**.
   - **Android:** in Chrome, open the menu, then **Add to Home screen** or **Install app**.
3. Open the installed app. On iPhone, do the next steps there and not in Safari, because the two don't share saved data.
4. Paste the token. Tap **Create one** for the encryption password, and copy it.
5. Tap **Save**, and allow location when the phone asks. Keep *precise* location on.

### 4. Set up the viewing phone

Open the `view.html` address, install it the same way, and enter the same encryption password. No token is needed here.

## Security

- **Encryption:** titles, notes, times and coordinates are encrypted on the phone with AES-256-GCM before they are sent. The key comes from the password.
- **Still public:** that something was sent, when, and by which GitHub account.
- **Never put the token or the password in this repository**, or in an issue or commit.
- **Anyone can download the encrypted files** and try passwords for as long as they like. Use the long generated password.
- **Anyone who learns the password can read every earlier location too**, because GitHub keeps the history.
- **Who can write:** whoever holds the token, plus you as the owner. GitHub can't limit a token to one folder, so the token can also change the app's own files. To prevent that, open **Settings > Rules > Rulesets**, create a branch ruleset for `main`, set it to Active, leave the bypass list empty, and turn on **Restrict updates**. Switch it off when you update the app yourself.
- **Lost phone:** delete the token on GitHub right away. This stops new entries. The password was stored on that phone too, so start over with a new one.

## Good to know

- The entries are on a branch named `data`, which the app creates by itself.
- To start over or change the password, delete the `data` branch, then open the sending app's settings, enter a new password and tap **Save**. Copies made earlier may still exist, so delete the whole repository if the old entries must go.
- Without internet, a location waits on the phone and is sent the next time the app is open with a connection. It is not encrypted while it waits.
- The view page refreshes every 3 minutes while it is open. It doesn't send notifications.
- Other GitHub Pages sites on the same account share browser storage with these apps, so only host sites you trust there.
