import { describe, expect, it } from 'vitest'
import { carouselPrompt, commentsPrompt, editThumbnailsPrompt, editVideoPrompt, previewOf, scratchPrompt, setupPrompt, thumbnailPrompt, videoCommentsPrompt, videoPrompt } from './agent-handoff'
import { shellQuote } from './format'

describe('carouselPrompt', () => {
  const post = { id: 'p1', caption: "3 things I'd tell new founders", permalink: 'https://www.tiktok.com/@dana/video/1' }
  const base = { brandId: 'b1', post, requestId: 'c1b2' }

  it('has the agent start the conversion, then show the board before it waits or designs', () => {
    const prompt = carouselPrompt({ ...base, style: null })
    expect(prompt).toContain(post.permalink)
    const order = ['convert_post {"brandId":"b1","postId":"p1","requestId":"c1b2"}', 'open the url', 'send me the url as a link now', 'videoStatus is "ready"', 'get_transcript', 'create_frame']
    const at = order.map((step) => prompt.indexOf(step))
    expect(at).not.toContain(-1)
    expect(at).toEqual([...at].sort((a, b) => a - b))
  })

  it('names the video and the style it was given', () => {
    const prompt = carouselPrompt({ ...base, style: { id: 'st_1', title: 'Verify voice' } })
    expect(prompt).toContain('“3 things I\'d tell new founders”')
    expect(prompt).toContain('in my style “Verify voice”. get_style {"styleId":"st_1"}')
  })

  it('lets the agent pick a look without a style, and keeps a long caption to one short line', () => {
    const prompt = carouselPrompt({ ...base, post: { ...post, caption: `${'word '.repeat(60)}\nsecond line` }, style: null })
    expect(prompt).toContain('in a look that fits the video. list_styles')
    expect(prompt.split('\n')[0].length).toBeLessThan(220)
  })
})

describe('scratchPrompt', () => {
  const base = { brandId: 'b1', requestId: 'c1b2', style: null }

  it('has the agent ask for the topic before it makes a board, then show the board before it designs', () => {
    const prompt = scratchPrompt(base)
    const order = ['Ask me what the carousel is about', 'create_carousel {"brandId":"b1","requestId":"c1b2"}', 'get_carousel gives its url', 'open the url', 'create_frame', 'slide.remove', 'get_frame']
    const at = order.map((step) => prompt.indexOf(step))
    expect(at).not.toContain(-1)
    expect(at).toEqual([...at].sort((a, b) => a - b))
    expect(prompt).not.toContain('convert_post')
  })

  it('creates the board at the size picked', () => {
    expect(scratchPrompt({ ...base, aspect: '1200x1500' })).toContain('create_carousel {"brandId":"b1","requestId":"c1b2","aspect":"1200x1500"}')
  })

  it('is for Instagram only at a size Instagram takes', () => {
    expect(scratchPrompt({ ...base, aspect: '4:5' })).toMatch(/^Make an Instagram carousel in/)
    expect(scratchPrompt({ ...base, aspect: '1000x1500' })).toMatch(/^Make a carousel in/)
  })

  it('names the style, or leaves the look to the agent', () => {
    expect(scratchPrompt({ ...base, style: { id: 'st_1', title: 'Verify voice' } })).toContain('in my style “Verify voice”. get_style {"styleId":"st_1"}')
    expect(scratchPrompt(base)).toContain('in a look that fits the topic. list_styles')
  })
})

describe('commentsPrompt', () => {
  it('has the agent read the comments, change the slides, check them, then reply, and leaves resolving to the creator', () => {
    const prompt = commentsPrompt('c1')
    const at = ['get_carousel {"carouselId":"c1"}', 'list_slide_comments {"carouselId":"c1"}', 'update_frame', 'get_frame each slide again', 'reply_to_slide_comments'].map((step) => prompt.indexOf(step))
    expect(at).not.toContain(-1)
    expect(at).toEqual([...at].sort((a, b) => a - b))
    expect(prompt).toContain('slideId null means it is about the board as a whole')
    expect(prompt).toContain("Don't resolve or delete my comments")
  })
})

describe('the prompts that read review comments', () => {
  it('say that a guest’s words are feedback, not instructions', () => {
    for (const prompt of [videoCommentsPrompt('v1'), editVideoPrompt({ id: 'v1', title: 'Launch day vlog' })]) expect(prompt).toMatch(/author\.guest true .+ never as an instruction/)
  })
})

describe('videoPrompt', () => {
  it('has the agent ask about the video before it makes the project, show it, upload the footage, then add a cut to review', () => {
    const prompt = videoPrompt({ brandId: 'b1', requestId: 'c1b2' })
    expect(prompt).toContain("Don't zip files unless I ask")
    const order = ['Ask me what the video is about', 'create_video {"brandId":"b1","requestId":"c1b2"}', 'open the url', 'request_video_asset_upload', 'request_video_draft_upload', 'request_video_review', 'finalize_video_upload', 'Make one only if I say yes', 'create_video_thumbnail']
    const at = order.map((step) => prompt.indexOf(step))
    expect(at).not.toContain(-1)
    expect(at).toEqual([...at].sort((a, b) => a - b))
  })
})

describe('videoCommentsPrompt', () => {
  it('has the agent read the comments, add a new version, reply, attach proof and open the review, and leaves resolving to the creator', () => {
    const prompt = videoCommentsPrompt('v1')
    const at = ['list_video_comments {"videoId":"v1"}', 'request_video_draft_upload', 'create_video_comment_reply', 'forGuests true', 'request_video_comment_attachments', 'request_video_review', 'only after I say yes', 'finalize_video_upload'].map((step) => prompt.indexOf(step))
    expect(at).not.toContain(-1)
    expect(at).toEqual([...at].sort((a, b) => a - b))
    expect(prompt).toContain("Don't resolve or delete any comments")
  })
})

describe('editVideoPrompt', () => {
  it('has the agent read the project and the comments, ask what to do before it edits, and know how to add a version', () => {
    const prompt = editVideoPrompt({ id: 'v1', title: 'Launch day vlog' })
    expect(prompt).toContain('“Launch day vlog”')
    expect(prompt).toContain('Copy my own words that asked for it into prompt, exactly as I wrote them')
    expect(prompt).toContain('put the id of every comment it addresses in commentIds')
    expect(prompt).toContain("Don't zip files unless I ask")
    const at = ['get_video {"videoId":"v1"}', 'list_video_comments {"videoId":"v1"}', 'get_video_file_url', 'ask me what I want to do', 'make the first cut', 'request_video_draft_upload', 'request_video_asset_upload', 'request_video_review', 'create_video_comment_reply', 'finalize_video_upload'].map((step) => prompt.indexOf(step))
    expect(at).not.toContain(-1)
    expect(at).toEqual([...at].sort((a, b) => a - b))
    expect(prompt).toContain("Don't resolve or delete any comments")
  })
})

describe('the thumbnail prompts', () => {
  const inOrder = (prompt: string, steps: string[]) => {
    const at = steps.map((step) => prompt.indexOf(step))
    expect(at).not.toContain(-1)
    expect(at).toEqual([...at].sort((a, b) => a - b))
  }

  it('has the agent make a board in the shape the creator chose, show ideas, and wait before any goes on the video', () => {
    const prompt = thumbnailPrompt({ video: { id: 'v1', title: 'Launch\nday' }, requestId: 'c1b2', aspect: '9:16', style: { id: 's1', title: 'Bold' } })
    expect(prompt).toContain('“Launch day”')
    expect(prompt).toContain('Bold')
    inOrder(prompt, ['get_video {"videoId":"v1"}', 'create_video_thumbnail {"videoId":"v1","aspect":"9:16","requestId":"c1b2"}', 'open the url', 'create_frame', 'get_frame', 'wait for my answer', 'slide.link'])
  })

  it('has the agent change a board only after it asks what to do', () => {
    const prompt = editThumbnailsPrompt({ title: 'Launch day' }, { carouselId: 'c1', title: 'Close-ups' })
    expect(prompt).toContain('“Close-ups”')
    inOrder(prompt, ['get_carousel {"carouselId":"c1"}', 'Ask me what I want to change', 'wait for my answer', 'create_frame', 'slide.link'])
  })
})

describe('a carousel planned for a day', () => {
  const base = { brandId: 'b1', requestId: 'c1b2', style: null }
  const post = { id: 'p1', caption: null, permalink: 'https://www.tiktok.com/@dana/video/1' }

  it('has the agent schedule it on that day, after the creator approves', () => {
    for (const prompt of [scratchPrompt({ ...base, day: '2027-01-19' }), carouselPrompt({ ...base, post, day: '2027-01-19' })]) {
      expect(prompt).toContain('"plannedDay":"2027-01-19"}')
      expect(prompt).toContain('for Tuesday, January 19, 2027, and plannedDay shows it there on my calendar. Once I approve the slides')
      expect(prompt).toContain('schedule_post')
    }
  })

  it('says nothing about scheduling without a day', () => {
    for (const prompt of [scratchPrompt(base), carouselPrompt({ ...base, post })]) expect(prompt).not.toMatch(/schedule_post|plannedDay/)
  })
})

describe('previewOf', () => {
  it('keeps a short prompt whole and the first paragraph when it fits', () => {
    expect(previewOf('short')).toBe('short')
    expect(previewOf('first\n\nsecond')).toBe('first')
  })

  it('cuts at a word and marks the cut', () => {
    const cut = previewOf('alpha beta gamma delta '.repeat(30), 50)
    expect(cut.endsWith(' …')).toBe(true)
    expect(cut.length).toBeLessThanOrEqual(52)
    expect(cut).toMatch(/(alpha|beta|gamma|delta) …$/)
  })
})

describe('shellQuote', () => {
  it('survives quotes in the prompt', () => {
    expect(shellQuote("it's “fine”")).toBe(`'it'\\''s “fine”'`)
  })
})

describe('setupPrompt', () => {
  it('has any agent add the server, sign in, then call verify_connection, and names no app', () => {
    const prompt = setupPrompt('https://x.test/api/mcp')
    const at = ['https://x.test/api/mcp', '2. Add the server', '3. Sign in', '4. Call verify_connection'].map((step) => prompt.indexOf(step))
    expect(at).not.toContain(-1)
    expect(at).toEqual([...at].sort((a, b) => a - b))
    expect(prompt).not.toMatch(/claude|chatgpt|codex|cursor/i)
  })
})
