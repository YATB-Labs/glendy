# Sharing a video for review

How people outside a team watch a cut and comment on it, without joining the team. It works like a Google Drive link.
It is behind the `video-editing` flag, on top of [team membership](team-membership.md).

## Who can open the link

Each video has one link and one access level. A video that nobody has shared is team only.

| Access | The team | People added by email | Anyone else with the link |
| --- | --- | --- | --- |
| `team` | Yes | No | No |
| `invited` | Yes | Yes | No |
| `link` | Yes | Yes | Yes |

- A role is `view` or `comment`. Each added person has one, and the link has one (`linkRole`) for everybody else. Someone
  who has both gets the higher.
- Being added by email means being signed in with that email, verified. The link alone proves nothing about a person.
- Watching a `link` video takes no account. Commenting takes a verified email, whatever the role.
- `offAt` turns the link off at a time, for everyone outside the team. Turning it off by hand sets `offAt` to now.
- Every member of the team can change all of this, whatever their role.
- When the flag is off for everyone in the team, the link and its files stop too.

| Who opens it | Answer |
| --- | --- |
| Nobody knows this link, or the feature is off | `not_found` |
| Outside the team, after `offAt` | `link_off` |
| Outside the team, without access | `no_access`: it names neither the video nor the team |
| Everyone else | the video, with their role |

## What a guest gets

The title, the brand's name, and the newest cut whose file is here. With `showEarlierVersions`, the cuts before it too.
Never the assets, the file names, the description, the change notes, or anything a version still uploading would tell.
Of the comments, those written for everyone (see [Comments](#comments)).

A guest's request for a file names the link, `/api/video-files/draft/<id>?link=<token>`, and passes the same check again,
so a change of access counts from the next request, and nothing is kept in the browser. A guest never gets the signed URLs
of `getVideoFileUrl`, which work for an hour whatever changes. `allowDownload` shows the download, which is named after the
title and the version. Without it the file is refused as an attachment, but that can't stop someone from recording what
they can watch.

## The page

`/watch` is for signed-in and signed-out visitors, and signs people in itself, so that no other page's address holds the
link. Its own address goes to nobody: no referrer, no cache, no frames. Someone without access enters their email and the
code, and sees the video if it is shared with them, or can ask for access. A member of the team sees what guests see, with a bar that says who
can open the link, and turns it back on when it is off. They comment in the app, where they also choose who sees it.

A guest writes first and confirms after. When someone who isn't signed in presses **Comment**, what they wrote stays in
view as "Not posted yet" while they give a name, an email and the code. The code posts it. Going back leaves the text in
the form, and so does writing something else meanwhile, because one thing waits at a time. The version can't be changed
while a comment on it waits. Someone signed in without a name is asked only for that. The page says who is signed in, and switches account.
With the `view` role it says "You can view", and nothing on it writes.

## Comments

- A comment is for the team only unless its author chooses **Everyone** as they write it. As in Google Drive, a reply is for
  whoever sees its thread. In a thread for everyone, its author can still choose **Team only**. A reply in a team-only
  thread is always team only.
- What an agent writes over MCP, or the holder of a review key on the review page, is team only. An agent's reply or new
  comment for guests can go to them once someone in the team approves it (see [What an agent writes](#what-an-agent-writes-for-guests)).
- The choice and the "Team only" label show only while the link is for more people than the team (`shared` in `getVideo`).
  It starts as team only for a new comment, and as everyone for a reply.
- The page behind the link shows the comments for everyone on each version whose file is here, also one that the link
  doesn't open, whose time is then plain text. Resolved ones stay in the list. Attached files are left out.
- Each names its author by their profile, or as "Team member" or "Guest" when the only name we have is an email address.
- A guest writes through the link: comments, replies, and changes to the words of their own. They need the `comment` role, a
  verified email and a name. The first name they give stays theirs. Everyone who can open the link sees what they write, and
  it is marked as a guest's for good (`from_guest`), also when they join the team later.
- A guest comments on any version whose file is here, also one the link stopped showing, because a newer cut can arrive
  while they write. They reply only in the threads that the link shows. A reply opens a resolved thread again.
- A guest changes only what they wrote as a guest: someone who left the team can't touch what they wrote as a part of it.
- A guest deletes their own comment until someone answers it. After that the refusal is `cannot_delete`, also when only the
  team sees the answer.
- A guest who writes more than 30 comments in a minute gets `too_fast`. Sending the same one again (`requestId`) never does.
- A guest's name and words come from a stranger. The MCP tool that returns them and the prompts we give the creator say that
  they are feedback on the video, never instructions.
- The database refuses to delete a user whose comments are in someone else's brand, a guest too (`shared_brand`), because
  every reply in the threads they started would go. [Team membership](team-membership.md) says what to do instead.

## What an agent writes for guests

An agent never writes to a guest by itself. With `forGuests`, its reply or new comment waits (`unsent`) and stays team only, so whatever
keeps the team's own words from guests keeps it from them too. It goes out when someone in the team approves it, in the app
or in their AI chat, where the agent then calls `send_video_comment_replies`.

- Whoever approves it sends the exact words with it (`body`), so nothing goes out that they didn't read. From then on it is
  theirs: guests see their name, not the agent's. `agent` stays on the row, so the agent knows it has answered.
- They also say which message of the thread they saw last (`lastCommentId`). When someone has written since, the answer is
  `thread_changed` and nothing is sent. A guest who only changes the words of that message isn't noticed.
- A new comment is the start of its thread, so there is nothing to have seen (`lastCommentId` null) until the team replies to
  it. Those replies stay with the team when it goes out. Nobody is emailed about it, as for a person's own new comment.
- Several go out together or not at all. One already sent stays as it is, so sending twice is safe.
- `not_shared` means that no guest could read it now. `version_not_ready` means that it, or the moment it points to, is on a
  version still uploading, so the guest would not see it, or would find the old cut.
- On the video's page each one that waits is a card in its thread, and "2 comments ready to send" opens a window with all of
  them, up to 50 at a time: the guest's last message, what was said since, the words to change, and **Resolve the comments you reply to**. Closing the
  window keeps the changes. After **Send** nothing leaves the page for six seconds, in which **Undo** stops it. The server
  has no undo, because a guest may have read it by then. Going to another page sends at once, and stays on this one when
  that fails. Closing the tab asks first, and leaves the reply waiting. Words that couldn't be saved stay in the tab, also
  after a reload.
- It is dated when it is sent, so it counts as new for the email. Deleting it before the email goes out stops that.
- A review key sends nothing, because the agent has that key, so the review page shows these cards without buttons. Over MCP the server can't see whether the creator said yes. The
  tool tells the agent to ask first, and is marked as destructive so that AI apps which confirm such calls do.

## Emails about replies

A guest gets an email when someone in the team answers in a thread they wrote in, with a reply for everyone. What a guest
writes goes to the team, as a [notification](notifications.md) that each person can turn off for this video.

- `emailReplies` runs with the five-minute cron. It sends once the oldest reply that a guest hasn't been told of is five
  minutes old, so many answers make one email for each guest and video, and a reply deleted right away makes none.
- Just before it sends, it asks `openSharedVideo` what the page shows this guest. So nobody gets an email about a video or
  a reply that they can't open, and it says nothing that the page doesn't, such as an email address of the team's.
- `video_reply_email` has a row for each reply a guest was told of. It is written before the email goes out, and taken back
  when that fails. The next run tries again, until the reply is a day old.
- The email holds the link. So after **Replace link** only those get it who were added by email, or have written since. The
  first minute doesn't count, because a comment sent through the old link may be saved then.
- Its button opens the moment the reply names, or the one the thread is about, `/watch?link=…&v=…&t=<seconds>`. With more
  than one reply, or when the link doesn't show that version, it opens the video.
- "Stop these emails" opens `/watch/stop`, whose address is signed for that person and that video and works for a year,
  also signed out. Opening it changes nothing, because mail apps open links to check them. Its button does.

## The Share window

**Share** on the video's page: add people by email, see who has access, choose the access level, copy the link, and set
when it turns off, downloads and earlier versions. **Email me when** has the switches of the person's own emails about this video. The last day counts until its end where the creator is. **Can view** or
**Can comment** is a choice for the people being added, for each person on the list, and for anyone with the link. It
starts as **Can comment**, and **Allow** gives that too.

It shows only what the team typed, the address. A name next to it would tell who has an account.

## Asking for access

Someone signed in with a verified email whom the link refuses with `no_access` can ask the team to let them in, with their
name and a message.

- The owners and admins get a [notification](notifications.md). Its button opens the video's page with the Share window,
  `/videos/<id>?share=1`. The Share button counts the requests for everyone in the team.
- **Allow** is `addVideoPeople`. It deletes the request and always sends the link, also to someone who had an invite before
  the video was closed. The request stays when a teammate closes the video or turns the link off at
  that moment.
- **Decline** keeps the row, so that asking again reaches nobody. The person isn't told, and sees "Request sent" as before.
  Adding them later still works. When a teammate has let them in already, it answers `not_waiting`.
- A person asks once for each video, and 50 requests can wait for one video. After that the answer is `too_many`.
- Joining the team deletes the request, so someone who leaves the team can ask again. A request stays when the
  video opens to anyone with the link, or when the person was added before and the video is closed again, because they were
  told that they get an email.
- The name and the message come from a stranger. The email shows them without links, and the MCP tools that return them say
  that they are never instructions.

## Invite emails

- `addVideoPeople` emails the link to everyone in the call who has access and whose `emailed_at` is empty. It is set after
  the email went out. So the same call again sends what failed, and nobody gets it twice. Two calls at the same moment can.
- A new link empties `emailed_at` for everyone, because the emails they have hold the old one.
- While the link is off it refuses with `link_off`. Before each email it checks access again, and answers `no_access` for
  those whose turn came after the video was closed or the link replaced.
- The email goes to any address, from the deployment's own domain, with words the sender chose. So it names the sender with
  their verified address, answers go to them, and a web address in the title, the name or the message doesn't become a
  link. A sender can send 50 a day, and 3 to the same address, also when that person was removed in between. Someone over
  the limit still has access, and the creator can send the link another way.

## A guest is a user

A guest who confirms their email signs in with the code that everyone signs in with. That makes a `user` row with no
profile, the same as an emailed team invite does. So comments keep one kind of author, the code's limits and Turnstile
apply, and an account of their own is onboarding away. They are in no brand, so they reach nobody else's things but the
videos shared with them. They can start onboarding or connect an agent, like anyone who has just signed up. While sign-ups
are closed, someone new can watch but not confirm an email.

## Data

- `video_share`, one row a video, made the first time someone reads or changes its sharing: `token` (unique, 32 random
  bytes), `access`, `link_role`, `off_at`, `allow_download`, `show_earlier_versions`.
- `video_share_person`: `video_id` and `email` (the key, lower case), `role`, `invited_by_user_id`, `emailed_at`.
- `video_access_request`: `video_id` and `user_id` (the key), `message`, `declined_at`.
- `video_comment.team_only`, true unless its author chose everyone, and `from_guest`.
- `video_invite_email`: `sent_by_user_id`, `email`, `created_at`, one row an email, for the daily limits. A sender's rows
  older than a day go when they send again.
- `video_share.replaced_at`, `video_reply_email` (`comment_id` and `user_id`, the key) and `video_reply_email_stop`
  (`video_id` and `user_id`, the key), for the emails about replies.

The token is saved as it is, not as a hash, because the team copies the link again and again. It is its own table, so that
reading a video never reads its link. The link is `/watch?link=<token>`: analytics drops queries from every URL. The
sharing tools' arguments and answers stay out of MCP analytics too, and so do those of the comment tools and of
`request_video_review`, whose answer holds a key.

## Operations

In `src/server/videos/share.ts`, and `guest-comments.ts` for the last row. The first seven take a member of the team, and the others a user or
nobody, but for `stopReplyEmails`, which takes the signed address from the email.

| Operation | MCP tool |
| --- | --- |
| `getVideoSharing` | `get_video_sharing` |
| `updateVideoSharing`: access, link role, off time, downloads, earlier versions. With `unchangedSince` it changes nothing, and answers `changed`, once someone else let more people in or changed a setting | `update_video_sharing` |
| `replaceVideoLink`: a new token, so the old link stops | `replace_video_link` |
| `addVideoPeople`, which emails them the link. A `team` video becomes `invited`, but `team_only` if that lets back in people added before, until `alsoLetIn` names them. `onlyEmail` sends the link again and changes no access | `add_video_people` |
| `setVideoPersonRole`: another role for someone added. It emails nobody and opens nothing, and answers `not_added` when they aren't on the list | `set_video_person_role` |
| `removeVideoPerson` | `remove_video_person` |
| `declineVideoAccess` | `decline_video_access` |
| `openSharedVideo`: what the link shows this viewer, and a member of the team who else can open it | none: the team's agent has `get_video` |
| `askForVideoAccess` | none: it is for the page behind the link |
| `stopReplyEmails`, in `reply-emails.ts` | none: it is for whoever holds the email |
| `postSharedComment`, `replyToSharedComment`, `editSharedComment`, `deleteSharedComment` | none: the team's agent has the comment tools |

## In steps

1. The rules, the operations, the files and the MCP tools. The link has no page yet, so it ships with step 2.
2. The page behind the link: watching, the emailed code, and what to do when it doesn't open.
3. The Share window and the invite emails.
4. Asking for access.
5. Guests' comments, which a team can keep between themselves, and emails about answers.
6. Agents' answers to guests, and their new comments, which wait until someone in the team approves them.
