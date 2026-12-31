---
title: Run the site as an admin
group: how-to
covers:
  - /admin
  - /admin/users/[username]
---

# Run the site as an admin

Owners and admins see **Admin** in the menu. Everyone else gets a not-found page. You can change only accounts whose role is below yours: the owner manages admins and users, an admin manages users. You can open any account's page to look at it. For an account you can't change (another admin or the owner) the page is read-only and says so at the top. Your own page, as an admin or the owner, offers Download, Unlink (Discord), Import, Visibility and Limits, but not Role, Disable, Delete, a reset link or removing your authenticator (turn that off in your own security settings). Every action is written to the log.

**Nothing changes until you press Save all.** On the account page and the Site tab every change is staged: the button turns into **Undo**, the row says what will happen when you save, and a floating bar shows how many changes are unsaved, with **Revert** and **Save all**. Leaving with unsaved changes asks first. Only things that give you something to take away act at once: **Download**, **Export**, **Create link** (the reset link), **Make an invite link** and **Revoke** on a pending invite.

The Admin page has three tabs: **Accounts**, **Site** and **Log**.

## Find an account

The **Accounts** tab lists each account with its role, status (Active, Disabled or Deleted), sign-in methods, size against its limit and when it was last active. Press any username, yours included, to open that account's page. Deleted accounts sit below in their own **Deleted** group, with the date they will be erased.

## Invite someone

1. Open the **Site** tab.
2. Pick a **Role** (only the owner can pick Admin) and press **Make an invite link**.
3. Press **Copy** and send the link. It is shown once and works for 14 days.

**Pending invites** lists unused links. Press **Revoke** to cancel one at once (an admin can revoke only User invites).

## Change who can sign up

On the **Site** tab, **Sign-up mode** is **Invite only**, **Open** or **Discord server**. Changes are staged and written when you press **Save all**.

To use **Discord server**:

1. In Discord, turn on Developer Mode (User settings, Advanced).
2. Right-click the server and choose **Copy Server ID**.
3. Paste it into **Discord server id** and press **Save all**.

People who sign in with Discord and are in that server can then create an account without an invite.

## Held usernames

A name stays held after a deleted or renamed account, so nobody else can take it. **Held usernames** shows who it was held for and until when. Press **Release**, then **Save all**, to free a name early. A deleted account's name shows **Erase first** until the account is erased.

## Trusted sites

Links to **Trusted sites** open straight away on other people's pages. Any other site shows a "You're leaving" page first. Type a site in **Add a site** and press **Add**, or press **Remove** on a row, then press **Save all**.

## View as someone

On a person's page, the **Help** section has **View as** followed by their name. It opens their account as they see it, so you can find what they are stuck on.

- It works only when the person has turned help on, or you are the owner (the owner can always view, and the person gets a note that you did). You can't view as yourself, as another admin (as an admin) or as a disabled or deleted account. The button is greyed out with the reason.
- A bar at the top says **Viewing as** and their name. Press **Stop** to end it and return to their page in Admin. It also ends when you sign out, when help runs out, or when the account is disabled or deleted.
- You can edit their coffees, recipes and settings as they would, except sign-in details (security, passwords, Discord, their username during setup), privacy and help, the Bean Conqueror upload key and deleting the account. Those controls say "Not available while viewing as someone". Admin is closed while you view.
- The log records when you started and stopped, and every change you save while viewing, under your name on their account. Saving their Ratings settings also sends them an alert.

## Help someone with their account

Open the person's page from the **Accounts** tab. The page has these sections.

- **Help:** whether the person has let admins help, and until when. They turn it on in their privacy settings.
- **Access:** the role (owner only), **Disable** or **Enable**, and **Delete**. Hidden on your own page.
- **Sign-in:** **Create link** for a reset link (works for 24 hours, shown once), **Remove** for the authenticator and **Unlink** for Discord. The person links Discord again from their security settings.
- **Data:** **Download** the account as a zip. **BQ export** downloads a `Beanconqueror.zip` to import into Bean Conqueror. See [The BQ export](#the-bq-export). **Brew data (zip)** imports a Bean Conqueror export (`Beanconqueror.zip`) the same way the person's own page does. See [Import or undo an import](#import-or-undo-an-import).
- **Visibility:** make the page public or private and pick its sections.
- **Limits:** the size limit in MB and the **Searches a month** allowance.
- **Activity:** the log entries for this account, with an **Export** button.

Role, Disable or Enable, Delete, Restore, Erase now, Remove, Unlink, a chosen import file, undoing an import, Visibility and Limits are all staged together. One press of **Save all** applies them all, and each change gets its own log entry. If one is refused (for example an import over the size limit), nothing is applied, except that an undo staged together with an import runs first and stays done. The message says so.

### Import or undo an import

After you choose a file under **Brew data (zip)**, **Coffees** decides what happens to its bags for this import only: **Their setting** follows the person's own choice, **Leave for review** lets them pick, and **Create automatically** makes the coffees now. The person's saved choice doesn't change.

**Imports** lists the account's imports from the last 6 months: when, who ran it and what it added. To take one back, press **Undo** and then **Save all**.

- It removes the beans, brews, gear and waters that import added, and the coffees made from them.
- It keeps coffees changed since, bags a later import added to, and gear or waters still in use. The result says how many.
- Rows the import only updated stay as they are.
- To take back everything, undo the newest import first. Importing the same file again brings it all back.

Imports from before this list existed can't be undone here.

### Disable or enable an account

**Disable** signs the person out and blocks sign-in once you press **Save all**. **Enable** lets them sign in again. Nothing is deleted.

### Delete and restore an account

1. Press **Download first** if you want a copy, then **Delete** and **Save all**.
2. The account is disabled and its pages say it isn't available. Its username stays held for 90 days.
3. To undo it within 90 days, open the account from the **Deleted** group and press **Restore** and **Save all**. Everything comes back as it was, including two-factor sign-in, so the person signs in as before.
4. To erase it sooner, type the username, press **Erase now** and then **Save all**. This cannot be undone. After 90 days the account is erased on its own.

### The BQ export

The row shows when the person's kept export was made, and how many changes and new beans the download would add to it. It uses the site's usual ticks plus the choices the person saved, and changes none of them. To change what is included, use **View as** and their Export to BQ page. Each download is logged.

Importing the file into Bean Conqueror replaces everything in the app, so follow the steps in [the export guide](how-export-to-bq.md). The button is greyed out when there is no kept export (it appears after the person's next import) or nothing to change.

### The download

The zip holds the account's data and images. It has no passwords or other secrets.

### Size limit

Each account can hold 250 MB by default. When an account is over the limit, imports and image uploads are refused with a message; logging and editing keep working. The person gets an alert at 90% of the limit. Raise it under **Limits**.

## Read the log

The **Log** tab lists the newest actions first: when, who, the action, the account and a detail. Press **Older** for more. An entry with no detail shows a dash. **Export** downloads the whole log as a CSV file (when, actor, account, action and detail); an account's page has the same button for just that account. Each export is logged.

## The command line

`scripts/accounts.ts` still does these tasks over SSH, which helps when the site is down.
