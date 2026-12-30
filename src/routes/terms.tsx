import { Link, createFileRoute } from '@tanstack/react-router'
import { ContactEmail, LegalPage, Section } from '#/components/legal'
import { siteConfig } from '#/lib/site'
import { BRANDED_CONTENT_POLICY_URL, MUSIC_USAGE_URL } from '#/lib/tiktok-publish'
import { YOUTUBE_GUIDELINES_URL } from '#/lib/youtube-publish'

export const Route = createFileRoute('/terms')({
  head: () => ({ meta: [{ title: `Terms of Service | ${siteConfig.name}` }], links: [{ rel: 'canonical', href: `${siteConfig.url}/terms` }] }),
  component: TermsOfService,
})

const { name, appName, company, host } = siteConfig

function TermsOfService() {
  return (
    <LegalPage title="Terms of Service" updated="December 30, 2026">
      <Section id="acceptance" title="Agreement to these terms">
        <p>
          These Terms of Service ("Terms") are an agreement between you and {company}, the company that runs {appName}{' '}
          ("{name}"), the app at {host} (the "Service"). In these Terms, "we", "us" and "our" refer to {company}. By
          creating an account or using the Service, you agree to these Terms and to our{' '}
          <Link to="/privacy">Privacy Policy</Link>. If you use the Service for a business or another person, you agree
          on their behalf and confirm you have the authority to do so. If you do not agree, do not use the Service.
        </p>
      </Section>

      <Section id="eligibility" title={`Who can use ${siteConfig.name}`}>
        <p>
          You must be at least 13 years old, and old enough to agree to these Terms where you live. If you are under
          18, you need a parent or guardian's permission. You must also be allowed to use each platform you connect
          under that platform's own terms.
        </p>
      </Section>

      <Section id="accounts" title="Your account">
        <p>
          Give accurate information when you sign up and keep it up to date. Keep your password and sign-in codes to
          yourself. You are responsible for everything that happens under your account. Tell us at <ContactEmail /> if
          you think someone else has accessed it.
        </p>
      </Section>

      <Section id="connected-accounts" title="Connected accounts and posting">
        <p>
          You can connect TikTok accounts, Instagram accounts, Facebook Pages and YouTube channels that you own or are authorized to
          manage. By connecting one, you allow {name} to read the information described in our{' '}
          <Link to="/privacy">Privacy Policy</Link> and, if you grant posting permissions, to publish on that
          account's behalf. If you grant comment and message permissions and turn on auto replies, you also allow{' '}
          {name} to reply to comments and send messages on that account's behalf, as your rules describe.
        </p>
        <p>
          {name} publishes only when you press Post, at a time you schedule, or, except on YouTube, when an AI agent you
          connected posts or schedules for you, and only the media, caption and settings chosen for that post, to the account chosen for
          it. With auto replies on, it also posts the replies and sends the messages in your rules, when a comment
          matches one, and posts, replaces or deletes a reply when you, or that agent, ask it to. It never posts or
          messages on its own otherwise. You are responsible for your posts, replies and messages, including
          Instagram's rules on messaging, just as if you had sent them on the platform directly.
        </p>
        <p>
          You can disconnect an account in {name} or remove {name}'s access on the platform at any time. See{' '}
          <Link to="/privacy" hash="data-deletion">
            Data deletion
          </Link>
          .
        </p>
      </Section>

      <Section id="your-content" title="Your content">
        <p>
          You own the content you upload to, make in or publish through {name} ("Your Content"). This includes your
          videos, photos and other uploads, and the carousels, slides, styles and captions you make, whether you make
          them yourself, with {name}'s built-in agent, or with your own AI agent connected to {name}, for example
          through our MCP server. We claim no ownership of Your Content. To the extent we have any rights in content
          the Service generates for you, we assign them to you.
        </p>
        <p>
          You give {company} a limited, non-exclusive, worldwide, royalty-free license to store, copy, process and
          display Your Content, and to transmit and publish it to the platforms you choose, only as needed to provide
          the Service to you and as you direct. This license ends when Your Content is deleted from the Service, except
          for content you already published to a platform, which that platform's terms govern.
        </p>
        <p>
          You confirm that you have all the rights needed to upload and publish Your Content, including rights to any
          music, footage, images, likenesses and trademarks in it, and that publishing it does not break any law or
          anyone else's rights.
        </p>
      </Section>

      <Section id="platform-terms" title="TikTok, Instagram, Facebook and YouTube terms">
        <p>
          When you use {name} with a platform, you must follow that platform's terms and policies, and they apply to
          everything you publish there. These include:
        </p>
        <ul>
          <li>
            the <a href="https://www.tiktok.com/legal/page/us/terms-of-service/en">TikTok Terms of Service</a>, and
            when you post to TikTok, TikTok's <a href={MUSIC_USAGE_URL}>Music Usage Confirmation</a> and, for branded
            content, TikTok's <a href={BRANDED_CONTENT_POLICY_URL}>Branded Content Policy</a>;
          </li>
          <li>
            the <a href="https://help.instagram.com/581066165581870">Instagram Terms of Use</a> and the{' '}
            <a href="https://www.facebook.com/terms">Meta Terms of Service</a>, including their community guidelines
            and policies for branded content;
          </li>
          <li>
            the <a href="https://www.youtube.com/t/terms">YouTube Terms of Service</a>. By connecting a YouTube channel to{' '}
            {name}, which uses YouTube API Services, you agree to be bound by them. When you post to YouTube, you confirm
            that your video follows them and YouTube's{' '}
            <a href={YOUTUBE_GUIDELINES_URL}>Community Guidelines</a>.
          </li>
        </ul>
        <p>
          You are responsible for disclosing promotional or paid content where a platform or the law requires it.{' '}
          {name}'s TikTok settings let you mark a post as promoting your own brand or as branded content.
        </p>
        <p>
          Each platform decides whether to accept, process, label, limit or remove a post. {name} does not control
          those decisions and is not responsible for them.
        </p>
      </Section>

      <Section id="acceptable-use" title="Acceptable use">
        <p>Do not use {name} to:</p>
        <ul>
          <li>publish content that is illegal, infringes anyone's rights, or breaks a platform's rules;</li>
          <li>post spam, or run fake, automated or deceptive engagement;</li>
          <li>connect or post to an account you are not authorized to manage;</li>
          <li>harass, threaten, impersonate or mislead anyone;</li>
          <li>
            access or try to access other users' data, probe or break the Service's security, or get around its limits;
          </li>
          <li>upload malware, or overload or disrupt the Service;</li>
          <li>scrape, copy or reverse engineer the Service, except where the law allows it.</li>
        </ul>
      </Section>

      <Section id="third-party-services" title="Third-party services">
        <p>
          {name} depends on services we do not control, including TikTok, Instagram, Facebook, YouTube, Google sign-in and our
          hosting provider. They can change, limit or stop their APIs or features at any time, which may change or
          stop parts of {name}. Your use of a third-party service is governed by its own terms, and we are not
          responsible for it.
        </p>
      </Section>

      <Section id="our-service" title="Our service">
        <p>
          {company} owns the Service, including its software, design and the {name} name and mascot. These Terms give
          you no rights to them except to use the Service as these Terms allow. If you send us feedback or ideas, we
          may use them without any obligation to you.
        </p>
        <p>
          We are improving {name} all the time, so features may change, and we may add or remove features or limits.
        </p>
      </Section>

      <Section id="termination" title="Ending your use">
        <p>
          You can stop using {name} at any time, and you can ask us to delete your account and data as our{' '}
          <Link to="/privacy" hash="data-deletion">
            Privacy Policy
          </Link>{' '}
          describes.
        </p>
        <p>
          We may suspend or close your account if you break these Terms, if a platform requires it, or if we need to
          protect the Service, other users or the public. Where we reasonably can, we will tell you first. If we stop
          offering the Service, we will give you reasonable notice. The sections on Your content (for content already
          published), disclaimers, limitation of liability, indemnity and governing law survive the end of these
          Terms.
        </p>
      </Section>

      <Section id="disclaimers" title="Disclaimers">
        <p>
          THE SERVICE IS PROVIDED "AS IS" AND "AS AVAILABLE". TO THE FULLEST EXTENT THE LAW ALLOWS, {company.toUpperCase()}{' '}
          DISCLAIMS ALL WARRANTIES, EXPRESS OR IMPLIED, INCLUDING WARRANTIES OF MERCHANTABILITY, FITNESS FOR A
          PARTICULAR PURPOSE AND NON-INFRINGEMENT. We do not promise that the Service will be uninterrupted or
          error-free, that analytics will be complete or exact, or that any post will be accepted by a platform or reach
          any audience.
        </p>
      </Section>

      <Section id="limitation-of-liability" title="Limitation of liability">
        <p>
          TO THE FULLEST EXTENT THE LAW ALLOWS, {company.toUpperCase()} WILL NOT BE LIABLE FOR ANY INDIRECT,
          INCIDENTAL, SPECIAL, CONSEQUENTIAL OR PUNITIVE DAMAGES, OR FOR ANY LOSS OF PROFITS, REVENUE, DATA, FOLLOWERS
          OR GOODWILL, ARISING FROM YOUR USE OF THE SERVICE. OUR TOTAL LIABILITY FOR ANY CLAIM RELATING TO THE SERVICE
          IS LIMITED TO THE GREATER OF THE AMOUNT YOU PAID US FOR THE SERVICE IN THE 12 MONTHS BEFORE THE CLAIM AND
          US$100. Some places do not allow these limits, so they may not all apply to you.
        </p>
      </Section>

      <Section id="indemnity" title="Indemnity">
        <p>
          You agree to defend and indemnify {company} against claims, losses and costs, including reasonable legal
          fees, arising from Your Content, your use of the Service, or your breach of these Terms or a platform's
          terms.
        </p>
      </Section>

      <Section id="governing-law" title="Governing law">
        <p>
          These Terms are governed by the laws of the State of Delaware, United States, without regard to its
          conflict of laws rules. Any dispute relating to these Terms or the Service will be heard in the state or
          federal courts located in the State of Delaware, and you and {company} consent to those courts'
          jurisdiction.
        </p>
      </Section>

      <Section id="changes" title="Changes to these terms">
        <p>
          We may update these Terms as {name} changes. We will change the "Last updated" date above, and if the
          changes are significant, we will tell you by email or in the app before they take effect. If you keep using
          the Service after changes take effect, you accept the updated Terms.
        </p>
      </Section>

      <Section id="contact" title="Contact us">
        <p>
          Questions about these Terms? Email <ContactEmail />.
        </p>
      </Section>
    </LegalPage>
  )
}
