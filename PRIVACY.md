# Jira Time Helper: Privacy Policy

Last updated: December 16, 2026

Jira Time Helper is a browser extension that starts and pauses pm.plaudit.com ("PM") timers from Jira tickets and Gmail messages, and writes the time entry notes. This policy covers the Chrome, Edge and Firefox versions.

**In short:** the developer runs no server and receives none of your data. Information goes only to Jira and PM, which you are already signed in to, and to the AI provider you choose. There are no ads and no analytics.

## What the extension reads

- **Jira:** the open ticket's key, title, description and project; tickets you viewed or updated today; and, when you click Copy task, the whole ticket including comments.
- **PM:** your timers, time entry notes, and the list of clients and projects.
- **Gmail:** when you start a timer from an email, or choose a different timer for it, the subject, the email addresses in that conversation, the latest message's text, and the conversation's ID. It also detects when you send a reply, so it can pause that email's timer.

## What is sent, and where

**To your AI provider** (Google Gemini or Anthropic Claude, using your own API key). Nothing is sent to an AI provider until you add a key.

- For tickets: the key, title, project name and a shortened description. This happens when you start a timer, open the extension's popup on a ticket, or when blank time entries are filled in, which can run automatically at the end of the day.
- For emails you start a timer from: the subject and up to 1,500 characters of the latest message. Quoted replies are removed where they can be detected, and email addresses, phone numbers and links in the message text are replaced with placeholders. The subject is sent as written. You can turn off "Use the email's text" in settings to send only the subject.
- To choose the right timer: the names of PM clients and projects.

The provider handles this data under its own terms. Google may use requests made with free Gemini API keys to improve its products; see the [Gemini API terms](https://ai.google.dev/gemini-api/terms) and [Anthropic's privacy policy](https://www.anthropic.com/legal/privacy).

**To PM:** the timer actions and notes, saved in your own PM account.

**To your clipboard:** text you choose to copy.

The Firefox version also downloads a small file from GitHub when you click Check for updates.

## What is stored in your browser

- Your settings and AI API keys
- Jira tickets you opened and when, for up to 7 days of use, and tickets you hid from today's list
- Up to 50 recent AI-written notes
- For up to 300 email conversations: the conversation ID, the subject (shortened), the note and the matching PM entry
- Which PM project goes with a Jira project, an email domain or, for personal email services, an email address
- A copy of the PM project list

This stays in the browser's local extension storage. It is not encrypted by the extension. Removing the extension deletes it.

## How the data is used

Only to start, pause and describe your time entries and show your day. It is never sold, used for advertising, used to judge creditworthiness, or read by the developer.

The use of information received from Google APIs will adhere to the [Chrome Web Store User Data Policy](https://developer.chrome.com/docs/webstore/program-policies/user-data-faq), including the Limited Use requirements. The same applies to all other user data the extension handles.

## Your choices

- Turn off the Gmail button, email text, or end-of-day filling in settings.
- Use the extension without an AI key. Notes then use the ticket's title.
- Remove the extension to delete everything it stored. Notes already saved in PM stay there.

## Changes and contact

Changes to this policy are posted on this page. For questions, [open an issue on GitHub](https://github.com/brianvoit/jira-timetrack/issues). Issues are public, so please don't include private information.
