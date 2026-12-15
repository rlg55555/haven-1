# Turning on co-op (Firebase setup)

Co-op needs a free Firebase project. Firebase is Google's service that holds the
shared station so both phones see the same thing. It takes about 10 minutes, on
the Windows PC, in Chrome. It's free (the "Spark" plan): no credit card needed.

Button names on Google's site change now and then. If something doesn't match
exactly, look for the closest name.

## 1. Create the project
1. Go to https://console.firebase.google.com and sign in with your Google account.
2. Click **Create a project** (or **Add project**).
3. Name it `haven-1` and click **Continue**.
4. Turn **off** Google Analytics (we don't need it). Click **Create project**, wait, then **Continue**.

## 2. Turn on automatic sign-in
1. In the left menu: **Build** (or **Security**) > **Authentication** > **Get started**.
2. Open the **Sign-in method** tab.
3. Click **Anonymous**, switch it **on**, click **Save**.

(This lets the game sign in by itself. Nobody types a password, and no email is collected.)

## 3. Create the database
1. In the left menu: **Build** (or **Databases**) > **Firestore Database** > **Create database**.
2. If it asks for an edition, pick **Standard**.
3. Location: pick one near you (for example `nam5 (United States)`). Click **Next**.
4. Choose **Start in production mode**. Click **Create**.
5. When it opens, click the **Rules** tab.
6. Delete everything in the box. Open `docs/firestore.rules` from the GitHub repo, copy all of it (Ctrl+A, Ctrl+C), paste it in the box (Ctrl+V), and click **Publish**.

## 4. Get the settings for the game
1. Click the **gear icon** next to "Project Overview" (top left) > **Project settings**.
2. Scroll to **Your apps** and click the **web** icon, which looks like `</>`.
3. Nickname: `haven-1-web`. Leave "Firebase Hosting" unticked. Click **Register app**.
4. You'll see a block of code with `const firebaseConfig = { apiKey: ..., ... }`.
   Copy that whole `firebaseConfig = { ... }` block.

## 5. Send it to Claude
Paste the block into the Haven-1 chat with Claude. Claude puts it into
`src/sync/firebaseConfig.ts` and starts a new build. (These settings are not
passwords: they are meant to live inside the app. The rules from step 3 protect the data.)

## 6. Play together
1. Install the new build on both phones.
2. On the phone that has the station you want to keep: **Menu** > **Share my station**. A 6-letter code appears.
3. On the other phone: **Menu** > type the code > **Join**.
4. Both phones now show the same station. The badge at the top right says **Co-op** and the code.

If it says "Sync problem", check the phone has internet, then re-open the app.
