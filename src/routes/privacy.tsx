import { Link, createFileRoute } from '@tanstack/react-router'
import { ContactEmail, LegalPage, Section } from '#/components/legal'
import { siteConfig } from '#/lib/site'

export const Route = createFileRoute('/privacy')({
  head: () => ({ meta: [{ title: `Privacy Policy | ${siteConfig.name}` }], links: [{ rel: 'canonical', href: `${siteConfig.url}/privacy` }] }),
  component: PrivacyPolicy,
})

const { name, appName, company, host } = siteConfig

function PrivacyPolicy() {
  return (
    <LegalPage title="Privacy Policy" updated="December 31, 2026">
      <Section id="introduction" title="Introduction">
        <p>
          In this Privacy Policy, "we", "us" and "our" refer to {company}, the company that runs {appName} ("{name}"),
          the app at {host}. {name} helps creators see how their content performs and publish new posts to TikTok,
          Instagram and Facebook. This policy explains what information {name} collects, how we use it, who we share
          it with, and how you can delete it.
        </p>
        <p>The short version:</p>
        <ul>
          <li>We use your data to run {name} for you: to show you your own analytics and to publish posts you submit.</li>
          <li>
            {name} posts to your accounts only when you press Post, at a time you schedule, or when an AI agent you
            connected posts or schedules for you. It replies to comments only by the auto-reply rules that you, or that
            agent, write and turn on, or when you, or that agent, write, change or delete a reply in Activity. It never
            posts, comments or messages otherwise.
          </li>
          <li>We do not sell your data, and we do not use it for advertising.</li>
          <li>
            You can disconnect an account at any time, and you can ask us to delete everything. See{' '}
            <a href="#data-deletion">Data deletion</a>.
          </li>
        </ul>
      </Section>

      <Section id="information-we-collect" title="Information we collect">
        <p>
          <strong>Your account.</strong> Your email address and name. If you set a password, we store only a secure
          hash of it, never the password itself. When you sign in with an email code, we store a hash of the code,
          and the code expires after 5 minutes. If you choose to sign in with Google, Google shares your name, email
          address and profile picture with us, along with the sign-in tokens Google issues. For each signed-in
          session we store the IP address and browser type it came from.
        </p>
        <p>
          <strong>Your waitlist sign-up.</strong> If you join the waitlist, your email address, which form on the page
          you used, and when you joined. We use it to send you one confirmation email and to tell you when you can
          start using {name}. To be taken off the list, email <ContactEmail />.
        </p>
        <p>
          <strong>Your answers during onboarding.</strong> The name you want us to call you, how you plan to use{' '}
          {name} (for example, as a creator or a manager), how you heard about us, your brand's name, and whether you
          receive product update emails.
        </p>
        <p>
          <strong>TikTok accounts you connect.</strong> When you connect a TikTok account, you choose what to allow on
          TikTok's consent screen. With your permission, {name} reads:
        </p>
        <ul>
          <li>
            Your profile: your TikTok open id and union id, username, display name, avatar, bio, profile link and
            verified badge.
          </li>
          <li>Your account stats: follower, following, likes and video counts.</li>
          <li>
            Your public videos: each video's title, description, link, cover image, duration, size, embed link, posting
            time and AI-generated label, with its view, like, comment and share counts.
          </li>
        </ul>
        <p>
          If you allow posting (TikTok's video.publish permission), {name} uses it only to publish the videos and
          photos that you, or an AI agent you connected, choose to post, with the text and settings chosen for that post.
        </p>
        <p>
          <strong>Instagram accounts and Facebook Pages you connect.</strong> {name} connects to Instagram and
          Facebook through Facebook Login for Business. You choose which business assets to share and which
          permissions to grant on Meta's screens. With your permission, {name} uses:
        </p>
        <ul>
          <li>
            instagram_basic, to read your Instagram profile (username, name, bio, website, profile picture, and
            follower, following and post counts) and your posts (caption, type, link, image or thumbnail, posting time,
            and like and comment counts).
          </li>
          <li>instagram_manage_insights, to read insights about your posts and account, such as reach and saves.</li>
          <li>instagram_content_publish, to publish photos and Reels you submit.</li>
          <li>
            instagram_manage_comments, to receive comments on your posts, post the replies in your auto-reply rules,
            and read, post, replace or delete a reply when you ask.
          </li>
          <li>
            instagram_manage_messages, to send the private message in your auto-reply rule to a person who commented,
            and, with Ask first, the link after they tap its button.
          </li>
          <li>pages_show_list, to list the Facebook Pages you shared with {name}.</li>
          <li>
            pages_read_engagement, to read each Page's name, username, link, description, picture and follower count,
            and its posts (text, link, image, type, posting time and share count).
          </li>
          <li>pages_manage_posts, to publish photos and videos you submit to your Page.</li>
          <li>
            business_management, because Facebook Login for Business shares your Instagram account and Pages through
            your business portfolio.
          </li>
        </ul>
        <p>
          <strong>YouTube channels you connect.</strong> {name} uses YouTube API Services. When you connect a channel, you
          choose what to allow on Google's consent screen. With your permission, {name} reads:
        </p>
        <ul>
          <li>Your channel: its id, handle, name, picture, description, link, and subscriber and video counts.</li>
          <li>
            Your public videos: each video's title, description, link, cover image, length, posting time and
            altered-content label, with its view, like and comment counts.
          </li>
          <li>From YouTube Analytics: how many times each of those videos was shared.</li>
        </ul>
        <p>
          {name} uses this to show you your own videos and how they perform, and to let{' '}
          <a href="#ai-agents">an AI agent you connect</a> list them. If you allow posting, {name} also uploads the videos
          you submit to your channel, with the title, description, visibility, made-for-kids answer and cover you chose.
          Only you and the members of your brand can post to YouTube, in {name} itself: an AI agent can't. {name} never
          changes or deletes the videos already on your channel.
        </p>
        <p>
          {name} sends messages only by your auto-reply rules, and only to people who commented on your posts. It does
          not read your inbox or store any other message.
        </p>
        <p>
          <strong>Access tokens.</strong> Connecting an account gives {name} access tokens from TikTok, Meta or Google. We
          store them encrypted and use them only to read the data above, to publish the posts you submit, and to send
          the replies and messages that you write or your auto-reply rules describe.
        </p>
        <p>
          <strong>Comments that match your auto-reply rules.</strong> We store the comment's text (up to 300
          characters), the commenter's username and Instagram id, and what we sent, to show you in Activity. We don't
          store comments that match no rule.
        </p>
        <p>
          <strong>Cover images.</strong> {name} copies the cover image of each imported post to private storage, so
          your analytics can show it after the platform's own link expires.
        </p>
        <p>
          <strong>Media and posts you create in {name}.</strong> The videos and photos you upload to publish, with
          their file name, type, size, length and dimensions. For each post you submit, we keep a record of the
          account it went to, the caption or title and settings you chose, its status, and the link and id the
          platform gives the published post, or the error it returned.
        </p>
        <p>
          <strong>Technical information.</strong> Our hosting provider processes standard request data, such as IP
          address and browser type, to deliver and protect the service, and we keep server logs to find and fix
          problems. Sign-in and sign-up forms use Cloudflare Turnstile to block bots. {name} uses cookies to keep you
          signed in and to associate product activity with a browser. Product telemetry includes page visits,
          interactions, error reports, and an internal account ID when you are signed in.
        </p>
      </Section>

      <Section id="how-we-use-information" title="How we use information">
        <ul>
          <li>To show you analytics about your own accounts and posts.</li>
          <li>
            To publish the posts you submit. {name} sends a post to a platform only when you press Post, at the time you
            scheduled, or, except on YouTube, when an AI agent you connected posts or schedules it for you, and only to
            the account chosen for that post.
          </li>
          <li>
            To send the replies and private messages your auto-reply rules describe, when a comment on your Instagram
            post matches one.
          </li>
          <li>To sign you in and send you sign-in codes.</li>
          <li>To operate, maintain and secure {name}, including preventing abuse and fixing problems.</li>
          <li>To measure how people use {name}, roll out features, and test product changes.</li>
          <li>To send you service notices and, unless you opt out, product updates and tips on using {name}.</li>
          <li>To meet legal obligations.</li>
        </ul>
        <p>
          We do not sell or rent your information. We do not use it, or any data from TikTok, Meta or YouTube, for
          advertising or to build advertising profiles, and we do not share it with data brokers.
        </p>
      </Section>

      <Section id="how-we-share-information" title="How we share information">
        <p>We share information only as follows:</p>
        <ul>
          <li>
            <strong>Cloudflare</strong> hosts {name}. It runs our servers and database, stores uploaded media and
            cover images, delivers sign-in emails, provides Turnstile bot protection, and measures page visits and page
            speed. See{' '}
            <a href="https://www.cloudflare.com/privacypolicy/">Cloudflare's privacy policy</a>.
          </li>
          <li>
            <strong>PostHog</strong> processes product usage and error reports for {name}. See{' '}
            <a href="https://posthog.com/privacy">PostHog's privacy policy</a>.
          </li>
          <li>
            <strong>Loops</strong> sends our product updates and tips. We give it your email address, name, account ID and
            sign-up date, and tell it if you haven't connected an AI agent, or when your free weekly calls are available again
            and for which of your brands, so that it can email you about it. It records whether you open these emails and
            click their links. See{' '}
            <a href="https://loops.so/privacy">Loops' privacy policy</a>.
          </li>
          <li>
            <strong>Google</strong>, only if you choose to sign in with Google or connect a YouTube channel. {name} reads your
            channel through its official APIs with your access token, and sends it the media, description and settings of
            each post you submit to YouTube. See{' '}
            <a href="https://policies.google.com/privacy">Google's privacy policy</a>.
          </li>
          <li>
            <strong>TikTok and Meta</strong>, only for accounts you connect. {name} calls their official APIs with your
            access tokens, and sends them the media, caption and settings of each post you submit, and, for your
            auto-reply rules, the replies and messages in them and the comment they answer. A published post is
            visible on the platform according to the audience you chose.
          </li>
          <li id="ai-agents">
            <strong>AI agents you connect</strong>, such as Claude or ChatGPT, only if you connect one to {name} and
            approve its access. The agent can read and change what you have in {name} for you. That includes a list of the
            posts {name} imported from your connected accounts: each one's account name, caption or title, link, type,
            length and posting time. For a YouTube channel, these are the details of your public videos. What the agent
            reads goes to the company that provides it, and that company's own terms and privacy policy apply. You can
            disconnect an agent at any time on the MCP page in {name}.
          </li>
          <li>
            <strong>Legal and safety reasons</strong>, when the law requires it, or to protect the rights, property
            or safety of our users, the public or {company}.
          </li>
          <li>
            <strong>Business transfers</strong>, if {company} is involved in a merger, acquisition or sale of assets.
            This policy will continue to apply to your information.
          </li>
        </ul>
      </Section>

      <Section id="platform-terms" title="TikTok, Meta and YouTube">
        <p>
          {name} accesses TikTok, Instagram, Facebook and YouTube only through their official APIs and only with your
          permission. We handle data from these platforms in line with the{' '}
          <a href="https://www.tiktok.com/legal/page/global/tik-tok-developer-terms-of-service/en">
            TikTok Developer Terms of Service
          </a>
          , the <a href="https://developers.facebook.com/terms">Meta Platform Terms</a> and the{' '}
          <a href="https://developers.google.com/youtube/terms/api-services-terms-of-service">
            YouTube API Services Terms of Service
          </a>
          , and we use it only to provide{' '}
          {name}'s features to you. {name}'s use and transfer of information received from Google APIs follows the{' '}
          <a href="https://developers.google.com/terms/api-services-user-data-policy">
            Google API Services User Data Policy
          </a>
          , including the Limited Use requirements.
        </p>
        <p>
          Your use of those platforms is governed by their own terms and privacy policies, including the{' '}
          <a href="https://www.tiktok.com/legal/page/us/privacy-policy/en">TikTok Privacy Policy</a>, the{' '}
          <a href="https://www.facebook.com/privacy/policy">Meta Privacy Policy</a>, the{' '}
          <a href="https://www.youtube.com/t/terms">YouTube Terms of Service</a> and the{' '}
          <a href="https://policies.google.com/privacy">Google Privacy Policy</a>.
        </p>
      </Section>

      <Section id="retention" title="How long we keep information">
        <ul>
          <li>We keep your account, onboarding answers and brand for as long as your account exists.</li>
          <li>
            We keep data imported from your connected accounts, cover image copies, uploaded media and post records
            while your account exists, or until you ask us to delete them.
          </li>
          <li>
            When you disconnect an account, we delete its access tokens at once. Its imported data stays stored but
            leaves your analytics, so reconnecting brings your history back. See{' '}
            <a href="#data-deletion">Data deletion</a> to remove it.
          </li>
          <li>
            YouTube data is the exception. We delete a channel's imported data and cover images when you disconnect it,
            unless another brand in {name} is still connected to it. We refresh the rest every day, and delete a video
            or channel we haven't been able to refresh for 30 days.
          </li>
          <li>
            Auto-reply activity, with the comments and usernames in it, is deleted 30 days after the comment, and at
            once when you disconnect the account.
          </li>
          <li>Sign-in codes expire after 5 minutes.</li>
          <li>Server logs and backups are kept for a limited time and then deleted on their normal schedule.</li>
        </ul>
      </Section>

      <Section id="data-deletion" title="Data deletion">
        <p>You control your data. You can remove it in three ways.</p>
        <p>
          <strong>1. Disconnect an account in {name}.</strong> On the Accounts page, choose Accounts, then
          Disconnect next to the account. {name} then:
        </p>
        <ul>
          <li>stops syncing the account and can no longer publish to it;</li>
          <li>deletes the account's stored access tokens;</li>
          <li>
            asks TikTok, Meta or Google to revoke {name}'s access, unless another {name} connection still relies on the same
            authorization;
          </li>
          <li>deletes the account's auto-reply activity and pauses its rules;</li>
          <li>removes the account's posts and stats from your analytics.</li>
        </ul>
        <p>
          A YouTube channel's imported data is deleted then too. For the other platforms, the account's imported profile,
          posts, stats and cover images stay stored, so reconnecting restores your history. To erase them, ask us to
          delete your data as described below.
        </p>
        <p>
          <strong>2. Remove {name} on TikTok, Facebook or Google.</strong> You can cut off {name}'s access from the platform
          itself at any time. On TikTok, go to Settings and privacy, then Security and permissions, then Apps and
          services permissions, and remove {name}. For Instagram and Facebook Pages, go to Facebook's Settings and
          privacy, then Settings, then Business integrations, and remove {name}. For
          YouTube, remove {name} on{' '}
          <a href="https://security.google.com/settings/security/permissions">Google's security settings page</a>. After that, {name} can no longer read
          from or post to the account. Data {name} already imported stays
          until you ask us to delete it, except YouTube data, which is deleted within 30 days.
        </p>
        <p>
          <strong>3. Ask us to delete everything.</strong> Email <ContactEmail /> from the email address on your{' '}
          {name} account with the subject "Delete my data". We will confirm the request comes from you, then delete
          your {name} account and all of its data, including your profile and onboarding answers, brands, connected
          accounts and their tokens, imported posts and stats, cover image copies, uploaded media and post records. We
          also delete your details from Loops and revoke {name}'s access on TikTok, Meta and Google. We delete YouTube data within 7 days,
          complete the rest within 30 days, and email you when it is done.
        </p>
        <p>
          Posts you published through {name} live on TikTok, Instagram or Facebook. Deleting your {name} data does not
          delete them there. Delete them on the platform.
        </p>
      </Section>

      <Section id="security" title="Security">
        <ul>
          <li>All traffic to {name} uses HTTPS.</li>
          <li>TikTok and Meta tokens are encrypted at rest with AES-256-GCM.</li>
          <li>Passwords and sign-in codes are stored only as hashes.</li>
          <li>
            Uploaded media and cover images are kept in private storage that is not publicly readable. When a platform
            needs to fetch a file to publish it, {name} gives it a signed link that expires after one hour.
          </li>
          <li>Sign-in is rate limited and protected against bots.</li>
        </ul>
        <p>
          No system is perfectly secure. If we learn of a breach that affects your information, we will notify you as
          the law requires.
        </p>
      </Section>

      <Section id="children" title="Children">
        <p>
          {name} is not directed at children under 13, and we do not knowingly collect information from them. If you
          believe a child under 13 has given us information, email <ContactEmail /> and we will delete it.
        </p>
      </Section>

      <Section id="your-rights" title="Your choices and rights">
        <p>
          You can ask us for a copy of your information, ask us to correct it, or ask us to delete it, by emailing{' '}
          <ContactEmail />. Depending on where you live, you may have further rights under local law, such as the
          right to object to or restrict some processing. We will not treat you differently for exercising them. You
          can opt out of product updates and tips at any time with the unsubscribe link in each email.
        </p>
      </Section>

      <Section id="international" title="Where we process information">
        <p>
          {company} is based in the United States. Cloudflare runs {name} on its global network, so your information
          may be processed in the United States and other countries.
        </p>
      </Section>

      <Section id="changes" title="Changes to this policy">
        <p>
          We may update this policy as {name} changes. We will change the "Last updated" date above, and if the
          changes are significant, we will tell you by email or in the app before they take effect.
        </p>
      </Section>

      <Section id="contact" title="Contact us">
        <p>
          Questions about this policy or your data? Email <ContactEmail />. You can also read our{' '}
          <Link to="/terms">Terms of Service</Link>.
        </p>
      </Section>
    </LegalPage>
  )
}
