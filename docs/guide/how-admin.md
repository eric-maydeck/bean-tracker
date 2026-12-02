---
title: Run the site as an admin
group: how-to
covers:
  - /admin
  - /admin/users/[username]
---

# Run the site as an admin

Owners and admins see **Admin** in the menu. Everyone else gets a not-found page. You can act only on accounts whose role is below yours: the owner manages admins and users, an admin manages users. Other admins and the owner are listed but not linked. Every action is written to the log.

The Admin page has three tabs: **Accounts**, **Site** and **Log**.

## Find an account

The **Accounts** tab lists each account with its role, status (Active, Disabled or Deleted), sign-in methods, size against its limit and when it was last active. Press a username to open that account's page. Deleted accounts sit below in their own **Deleted** group, with the date they will be erased.

## Invite someone

1. Open the **Site** tab.
2. Pick a **Role** (only the owner can pick Admin) and press **Make an invite link**.
3. Press **Copy** and send the link. It is shown once and works for 14 days.

**Pending invites** lists unused links. Press **Revoke** to cancel one (an admin can revoke only User invites).

## Change who can sign up

On the **Site** tab, **Sign-up mode** is **Invite only**, **Open** or **Discord server** (which also asks for the **Discord server id**). Press **Save**.

## Held usernames

A name stays held after a deleted or renamed account, so nobody else can take it. **Held usernames** shows who it was held for and until when. Press **Release** to free a name early. A deleted account's name shows **Purge first** until the account is erased.

## Trusted sites

Links to **Trusted sites** open straight away on other people's pages. Any other site shows a "You're leaving" page first. Type a site in **Add a site** and press **Add**, or press **Remove** on a row.

## Help someone with their account

Open the person's page from the **Accounts** tab. The page has these sections.

- **Help:** whether the person has let admins help, and until when. They turn it on in their privacy settings.
- **Access:** the role (owner only), **Disable** or **Enable**, and **Delete**.
- **Sign-in:** **Make a reset link** (works for 24 hours, shown once), **Remove authenticator** and **Unlink Discord**. The person links Discord again from their security settings.
- **Data:** **Download** the account as a zip, or **Import** a Bean Conqueror export (`Beanconqueror.zip`).
- **Visibility:** make the page public or private and pick its sections, then **Save visibility**.
- **Limits:** the size limit in MB and the **Searches a month** allowance. Press **Save**.
- **Activity:** the log entries for this account.

### Disable or enable an account

**Disable** signs the person out and blocks sign-in. **Enable** lets them sign in again. Nothing is deleted.

### Delete and restore an account

1. Press **Download first** if you want a copy, then **Delete** and confirm.
2. The account is disabled and its pages say it isn't available. Its username stays held for 90 days.
3. To undo it within 90 days, open the account from the **Deleted** group and press **Restore**. Everything comes back as it was, including two-factor sign-in, so the person signs in as before.
4. To erase it sooner, type the username and press **Erase now**. This cannot be undone. After 90 days the account is erased on its own.

### The download

The zip holds the account's data and images. It has no passwords or other secrets.

### Size limit

Each account can hold 250 MB by default. When an account is over the limit, imports and image uploads are refused with a message; logging and editing keep working. The person gets an alert at 90% of the limit. Raise it under **Limits**.

## Read the log

The **Log** tab lists the newest actions first: when, who, the action, the account and a detail. Press **Older** for more.

## The command line

`scripts/accounts.ts` still does these tasks over SSH, which helps when the site is down.
