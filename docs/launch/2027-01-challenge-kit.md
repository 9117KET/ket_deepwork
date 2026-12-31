# Launch kit: the January 2027 challenge

Everything needed to invite people into a group challenge: the timeline, the status video
script, the reply to each DM, and the WhatsApp group rules. Written 19 Dec 2026 for a season
from Monday 4 January to 30 June 2027 (178 days). Reuse it for any later season: change the
dates and the deadlines. Revised 31 Dec 2026: later video date, optional check-in, link handling.

The texts assume the app's rules: plan by 10:00 with at least one task on the day, an optional
check-in by 23:59, a missed day is one with neither, warning after one missed day, dropped after three in a row (`convex/_shared/challengeInactivity.ts`), at most 8 members
per challenge (`convex/_shared/challengeGroup.ts`), one seat per invite link, links valid 7 days
(`convex/challenges.ts`). If any of those change, update the texts below.

## Why 4 January, not 20 December

Decided with the owner on 19 Dec 2026.

- A 12-day December run ends just as the habit forms, and the pitch is half a year.
- Christmas (24 to 26 Dec) is when routines break, and the missed-day rule drops a member after
  three days. Strangers dropped in week one is a bad first impression.
- 23 Dec to 6 Jan is lecture-free and mostly Adecco leave: time to recruit and onboard.
- 1 January is a holiday; Monday 4 January is a clean start with 2 and 3 Jan to join.
- The rest of December is a private trial with 2 or 3 friends, to find bugs before strangers do.

## Timeline

| When | What |
|---|---|
| 20 to 22 Dec | Invite 2 or 3 close friends into a test challenge until 31 Dec, one link each |
| 23 to 27 Dec | Use it daily, note anything confusing, fix what turns up |
| 31 Dec or 1 Jan | Record and post the status video ("DM me, we start Monday 4 January") |
| 1 to 3 Jan | Reply to each DM with that person's own link; create the WhatsApp group, pin the rules |
| By Sun 3 Jan, evening | Everyone signs up, joins, writes their goals |
| 4 Jan to 30 Jun | The challenge runs. Someone can still join late: their join day never counts as missed |

### Before posting

- [ ] Sign up once on the live site with a new email address, sign out, sign in again.
- [ ] Create the challenge: "With others", length "Custom", 4 Jan to 30 Jun 2027, plan by 10:00,
      check in by 23:59. On step 2 open "Advanced" and type your real name: otherwise invitees see
      the front of your email address, and it can't be changed later.
- [ ] Write your own goals with care: everyone who opens an invite link sees them.
- [ ] More than 7 yes answers: open a second challenge with the same dates and its own group.
- [ ] Google sign-in names the app "nautical-wolf-453.convex.site", not Deepblock. Say email
      sign-up works too, or fix it with an own domain (owner's call).
- [ ] Check PR #67 (Time popover and the phone keyboard) on a real iPhone.

## Status video script (about 60 to 75 seconds)

**[Opening: face to camera, phone in hand]**
"For the last six months I've run my days on an app I built myself. Today I want to invite you
into it."

**[Show Today on your phone: Top 3, then High, Medium, Low]**
"Every morning I write down the three things that matter most today, and how long each one will
take. Below them go my High, Medium and Low tasks. Then I tick them off through the day."

**[Show the challenge page: your row and a partner's row]**
"I'm starting a challenge from Monday 4 January to the end of June. One simple act a day: by 10
in the morning, lock in your plan. In the evening you can check in on how the day went. The group sees who showed up and how much got done. Nobody sees your private tasks."

**[Back to face]**
"We'll have a WhatsApp group to keep each other going, share wins, and share what's hard.
Groups are small, eight people at most, so it stays personal."

"One honest rule: miss three days in a row and you're out of the challenge. You can rejoin, but
the point is to show up."

**[Close]**
"If you want in, DM me 'IN' by Sunday 3 January. I'll send you your own link. Let's make the first
half of 2027 the most focused six months we've had."

**On-screen caption:** *Starts Mon 4 Jan · runs to 30 June · DM me "IN"*

Filming: portrait, shots under 10 seconds, the real Today screen. Hide private tasks first, or
mark them "Hide from partner". Film your own row, or ask before showing someone else's.

## DM reply (sent with that person's own link)

> Yesss, welcome in! 🙌
>
> Here's how to join:
> 1. Open this link: **[your invite link]**
> 2. Tap "New here? Create an account" and sign up with your email (Google sign-in works too, but the Google screen shows a strange
>    web address rather than "Deepblock", that's normal)
> 3. Write 1 to 3 goals for the next six months, plus anything you want to stop doing
> 4. Tap "Join challenge"
>
> ⚠️ This link is only for you. It lets in one person, so please don't forward it. If a friend
> wants in, tell them to DM me.
>
> How it works from Monday 4 Jan:
> • By 10:00 → lock in today's plan (Top 3 plus your other tasks, with how long each takes)
> • In the evening → check in if you like, to note how it went
> • Miss 3 days in a row and you're dropped (you can rejoin)
>
> I'll add you to the WhatsApp group once you've joined. Any questions, just ask!

Send DMs one at a time: a challenge has one open link, and a fresh one appears on its page only
once the previous person has joined. If someone is slow, don't wait: send the same link to the
next person. Whoever joins first gets the seat, and the other one gets a fresh link from you.

## WhatsApp group rules (to pin)

```
*🎯 Deepblock challenge, 4 Jan to 30 June 2027*

*The daily rhythm*
1️⃣ *By 10:00:* open the app and *lock in today's plan*: your Top 3, then High, Medium and Low, each with how long it will take.
2️⃣ *In the evening (optional):* *check in*: tick what you did and mark your goals.

That's it. About 5 minutes a day.

*The rules*
• *Show up daily.* Miss one day and you get a warning. Miss *3 days in a row* and you're dropped. You can always rejoin, just message me.
• *Plan for real.* Put down what you'll actually do today, not a wish list.
• *Be honest.* A half-done day you report truthfully beats a perfect fake one.
• *Privacy:* the group sees your task titles and ticks. Anything personal, mark *"Hide from partner"* in the task menu. Then the group sees it only as a number, never the title.

*How we use this group*
✅ Share your locked-in plan with the *Share* button in the app, or a screenshot.
✅ Celebrate wins, big or small.
✅ Say when you're struggling. That's what the group is for.
✅ Nudge someone kindly if they haven't shown up. The app has a *Nudge* button too.
❌ No spam, forwards or selling.
❌ No judging anyone's goals. Everyone's race is their own.

*Every Sunday*
Share one line: your best day this week, and one thing you'll do better next week.

*Need help?*
App problems, a link that won't work, or you got dropped: message me directly.

Let's make these six months count. 💪
```

The Sunday line is a group habit, not an app feature.
