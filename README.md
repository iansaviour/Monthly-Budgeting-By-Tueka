# Monthly Budget

A phone-first budgeting site for GitHub Pages. People sign in with Google, set a projected amount per
category each month, record transactions, and can share their budget with other people.

GitHub Pages only serves files, so sign-in and data storage use Firebase (Google's app backend).
There is nothing to build or install.

## 1. Set up Firebase

1. Open <https://console.firebase.google.com> and create a project. Google Analytics is not needed.
2. **Authentication** > Get started > **Sign-in method** > turn on **Google** and save.
3. **Firestore Database** > Create database. Pick a location near you, such as `asia-southeast2` (Jakarta),
   and start in **production mode**. The location cannot be changed later.
4. In Firestore, open the **Rules** tab, replace everything with the contents of `firestore.rules`, and **Publish**.
   Do not skip this: these rules are what keeps each budget private.
5. **Project settings** > Your apps > add a **Web app**. Copy the `apiKey`, `authDomain`, `projectId` and `appId`
   values into `firebase-config.js`. They are not passwords and are safe to publish.

## 2. Publish on GitHub Pages

1. Create a GitHub repository and upload all the files in this folder to it.
2. Repository **Settings** > **Pages** > Source: **Deploy from a branch**, branch `main`, folder `/ (root)`, Save.
3. After a minute or so the site is at `https://YOUR-NAME.github.io/YOUR-REPOSITORY/`.
4. Back in Firebase: **Authentication** > **Settings** > **Authorized domains** > add `YOUR-NAME.github.io`.
   Sign-in fails until this is done.

## Install on a phone

- **iPhone**: open the site in Safari > **Share** > **Add to Home Screen**.
- **Android**: open the site in Chrome > menu (⋮) > **Add to Home screen** > **Install**.

It then opens full screen from its own icon, and also without a connection. On iPhone the installed app keeps its own
sign-in, so sign in once more there. New versions pushed to GitHub show up the next time the app is opened.

## Sharing

Profile > **Share with someone**, then enter the email of their Google account. The app does not send an email,
so use **Send app link** to tell them. They see the budget after signing in, and can add or change its categories and
transactions. Only the owner can rename the budget or change who has access.

## Month start day

Profile > **Month starts on**. With the 26th, December runs from 26 November to 25 December. It is a setting of each
budget, only the owner can change it, and every transaction counts in the month its date falls in.

If saving it is refused, the rules in Firebase are from an older version: publish `firestore.rules` again (step 1.4).

## Demo mode

Until `firebase-config.js` is filled in, the site runs as a demo that keeps data in the browser only.
Afterwards the demo is still available by adding `?demo` to the address.

To run it on a computer, serve the folder over HTTP (opening `index.html` as a file does not work).

## Files

| File | Purpose |
| --- | --- |
| `index.html`, `styles.css`, `icon.svg` | Page and design |
| `manifest.webmanifest`, `icon-*.png` | Name and icons of the installed app |
| `sw.js` | Lets the installed app open offline |
| `app.js` | Screens and forms |
| `store-firebase.js` | Google sign-in and Firestore |
| `store-demo.js` | Demo storage |
| `firebase-config.js` | Your Firebase project values |
| `firestore.rules` | Who can read and change what |
