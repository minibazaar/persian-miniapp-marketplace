/**
 * Curated AI-tools catalog (30 tools, editor-reviewed 13 Dec 2026) —
 * shared by Finder and unified search so both surfaces use the same
 * checked facts. Descriptions are the first sentence of each tool's
 * reviewed page (client/public/ai-tools/**); prices/free facts match
 * those pages. Payment never influences ordering here.
 */
import { normalizeText } from './search';

export interface AiTool {
  slug: string;
  name: string;
  category: string;
  monthlyUsd: number | null;
  free: boolean;
  noCard: boolean;
  privacyNoted: boolean;
  desc: { en: string; fa: string; ar: string };
}

export const AI_TOOLS: AiTool[] = [
  { slug: 'canva-ai', name: 'Canva AI', category: 'image', monthlyUsd: 12, free: true, noCard: false, privacyNoted: false,
    desc: { en: 'AI design suite inside Canva — Magic Write/Design, Dream Lab images, background remover, resize, text-to-video.', fa: 'مجموعه طراحی هوش مصنوعی داخل Canva — شامل Magic Write/Design، ساخت تصویر با Dream Lab، حذف پس‌زمینه، تغییر اندازه و تبدیل متن به ویدیو.', ar: 'حزمة تصميم بالذكاء الاصطناعي داخل Canva — تشمل Magic Write/Design، وصور Dream Lab، وإزالة الخلفية، وتغيير الحجم، وتحويل النص إلى فيديو.' } },
  { slug: 'capcut', name: 'CapCut', category: 'video', monthlyUsd: 15, free: true, noCard: false, privacyNoted: false,
    desc: { en: 'Free-first video editor (mobile/desktop/web) with templates, captions and AI effects, built for short-form.', fa: 'ویرایشگر ویدیوی رایگان‌محور (موبایل/دسکتاپ/وب) با قالب‌ها، زیرنویس و افکت‌های هوش مصنوعی، ساخته‌شده برای ویدیوهای کوتاه.', ar: 'محرر فيديو يبدأ مجانًا (جوال/سطح مكتب/ويب) مع قوالب وترجمة مصاحبة وتأثيرات ذكاء اصطناعي، مصمم للمقاطع القصيرة.' } },
  { slug: 'chatgpt', name: 'ChatGPT', category: 'writing', monthlyUsd: 8, free: true, noCard: false, privacyNoted: false,
    desc: { en: 'General AI assistant for chat, writing, analysis, images, voice, deep research and coding (Codex).', fa: 'دستیار عمومی هوش مصنوعی برای چت، نوشتن، تحلیل، تصویر، صدا، پژوهش عمیق و کدنویسی (Codex).', ar: 'مساعد ذكاء اصطناعي عام للدردشة والكتابة والتحليل والصور والصوت والبحث العميق والبرمجة (Codex).' } },
  { slug: 'claude', name: 'Claude', category: 'writing', monthlyUsd: 17, free: true, noCard: false, privacyNoted: true,
    desc: { en: 'AI assistant strong at long-form writing, analysis, research and coding (Claude Code on paid plans).', fa: 'دستیار هوش مصنوعی قوی در نوشتن بلند، تحلیل، پژوهش و کدنویسی (Claude Code در طرح‌های پولی).', ar: 'مساعد ذكاء اصطناعي قوي في الكتابة الطويلة والتحليل والبحث والبرمجة (Claude Code في الخطط المدفوعة).' } },
  { slug: 'cursor', name: 'Cursor', category: 'coding', monthlyUsd: 30, free: true, noCard: false, privacyNoted: true,
    desc: { en: 'AI code editor (VS Code fork) with agent/chat/tab completion across your codebase.', fa: 'ویرایشگر کد هوش مصنوعی (شاخه‌ای از VS Code) با عامل/چت/تکمیل با Tab در سراسر کدبیس شما.', ar: 'محرر كود بالذكاء الاصطناعي (نسخة متفرعة من VS Code) مع وكيل/دردشة/إكمال بـ Tab عبر قاعدة الكود لديك.' } },
  { slug: 'deepl', name: 'DeepL', category: 'writing', monthlyUsd: 8.74, free: true, noCard: false, privacyNoted: false,
    desc: { en: 'High-quality AI translation for text, documents and speech, with glossaries and formality control.', fa: 'ترجمه هوش مصنوعی باکیفیت برای متن، سند و گفتار، با واژه‌نامه و کنترل رسمیت.', ar: 'ترجمة ذكاء اصطناعي عالية الجودة للنص والمستندات والكلام، مع مسارد وتحكم في الرسمية.' } },
  { slug: 'descript', name: 'Descript', category: 'video', monthlyUsd: 16, free: true, noCard: true, privacyNoted: false,
    desc: { en: 'Edit audio/video by editing the transcript, with AI voice, filler-word removal, Studio Sound and clips.', fa: 'صدا/ویدیو را با ویرایش متن پیاده‌شده ویرایش کنید، با صدای هوش مصنوعی، حذف کلمات پرکننده، Studio Sound و کلیپ‌ها.', ar: 'حرر الصوت/الفيديو بتحرير النص المفرغ، مع صوت ذكاء اصطناعي، وإزالة كلمات الحشو، وStudio Sound، ومقاطع.' } },
  { slug: 'elevenlabs', name: 'ElevenLabs', category: 'audio', monthlyUsd: 6, free: true, noCard: false, privacyNoted: false,
    desc: { en: 'AI voice platform: text-to-speech, voice cloning, dubbing, speech-to-text, sound effects and music.', fa: 'پلتفرم صدای هوش مصنوعی: تبدیل متن به گفتار، شبیه‌سازی صدا، دوبله، تبدیل گفتار به متن، افکت‌های صوتی و موسیقی.', ar: 'منصة صوت بالذكاء الاصطناعي: تحويل النص إلى كلام، واستنساخ الصوت، والدبلجة، وتحويل الكلام إلى نص، والمؤثرات الصوتية والموسيقى.' } },
  { slug: 'fireflies-ai', name: 'Fireflies.ai', category: 'productivity', monthlyUsd: 10, free: true, noCard: false, privacyNoted: true,
    desc: { en: 'Meeting notetaker bot (Fred) joining Zoom/Meet/Teams, transcript + summary + action items in 100+ languages, searchable archive, CRM/task sync. Free.', fa: 'ربات یادداشت‌بردار جلسه (Fred) که به Zoom/Meet/Teams می‌پیوندد، متن پیاده‌شده + خلاصه + اقدام‌ها به بیش از 100 زبان، آرشیو قابل جست‌وجو، همگام‌سازی CRM/.', ar: 'روبوت تدوين ملاحظات اجتماعات (Fred) ينضم إلى Zoom/Meet/Teams، مع نص مفرغ + ملخص + بنود عمل بأكثر من 100 لغة، وأرشيف قابل للبحث، ومزامنة CRM/المهام. الخط.' } },
  { slug: 'flux', name: 'FLUX', category: 'image', monthlyUsd: null, free: false, noCard: false, privacyNoted: true,
    desc: { en: 'Text-to-image and image-editing model family (FLUX.1/2/3, Kontext, Klein) via open weights, BFL API, or hosts like fal.', fa: 'خانواده مدل تبدیل متن به تصویر و ویرایش تصویر (FLUX.1/2/3، Kontext، Klein) از راه وزن‌های باز، BFL API، یا میزبان‌هایی مانند fal.', ar: 'عائلة نماذج تحويل النص إلى صورة وتحرير الصور (FLUX.1/2/3، Kontext، Klein) عبر الأوزان المفتوحة، أو BFL API، أو مضيفين مثل fal.' } },
  { slug: 'gamma', name: 'Gamma', category: 'productivity', monthlyUsd: 9, free: true, noCard: true, privacyNoted: false,
    desc: { en: 'Prompt/notes/files → presentations, documents, simple websites and social posts, chat-edited, export PDF/PPTX/PNG/Google Slides.', fa: 'از پرامپت، یادداشت یا فایل به ارائه، سند، وب‌سایت ساده و پست شبکه اجتماعی می‌رسید؛ ویرایش با چت انجام می‌شود و خروجی PDF/PPTX/PNG/Google Slides دارد. نس.', ar: 'من موجّه أو ملاحظات أو ملفات إلى عروض تقديمية ومستندات ومواقع بسيطة ومنشورات لوسائل التواصل، مع التحرير بالمحادثة والتصدير بصيغ PDF/PPTX/PNG/Google Slid.' } },
  { slug: 'gemini', name: 'Gemini', category: 'productivity', monthlyUsd: 4.99, free: true, noCard: false, privacyNoted: false,
    desc: { en: 'Google\'s AI assistant across chat, Gmail/Docs/Drive, image/video generation, Deep Research and voice (Gemini Live).', fa: 'دستیار هوش مصنوعی Google در چت، Gmail/Docs/Drive، تولید تصویر و ویدیو، Deep Research و صدا (Gemini Live).', ar: 'مساعد Google للذكاء الاصطناعي في المحادثة وGmail/Docs/Drive وتوليد الصور والفيديو وDeep Research والصوت (Gemini Live).' } },
  { slug: 'github-copilot', name: 'Muse', category: 'coding', monthlyUsd: 10, free: true, noCard: false, privacyNoted: false,
    desc: { en: 'AI completions, chat and agent mode inside VS Code, Visual Studio, JetBrains and other IDEs.', fa: 'تکمیل کد، چت و حالت عامل هوش مصنوعی در VS Code، Visual Studio، JetBrains و دیگر محیط‌های توسعه.', ar: 'إكمالات ذكاء اصطناعي ومحادثة ووضع وكيل داخل VS Code وVisual Studio وJetBrains وبيئات تطوير أخرى.' } },
  { slug: 'grammarly', name: 'Grammarly', category: 'writing', monthlyUsd: 12, free: true, noCard: false, privacyNoted: false,
    desc: { en: 'Grammar, spelling, tone and AI rewriting assistant across browser, docs and email.', fa: 'دستیار دستور زبان، املا، لحن و بازنویسی با هوش مصنوعی در مرورگر، اسناد و ایمیل.', ar: 'مساعد للنحو والإملاء والنبرة وإعادة الصياغة بالذكاء الاصطناعي في المتصفح والمستندات والبريد الإلكتروني.' } },
  { slug: 'hailuo-minimax', name: 'Hailuo AI', category: 'video', monthlyUsd: 10.5, free: true, noCard: false, privacyNoted: false,
    desc: { en: 'MiniMax H3/Hailuo text/image-to-video, 4–15s clips up to 2K with sound; paid plans also broker Veo 3.1 / Sora 2.', fa: 'تبدیل متن و تصویر به ویدیو با MiniMax H3/Hailuo، کلیپ‌های 4–15 ثانیه‌ای تا کیفیت 2K همراه با صدا؛ پلن‌های پولی Veo 3.1 / Sora 2 را هم واسطه‌گری می‌کنند.', ar: 'تحويل النص والصورة إلى فيديو عبر MiniMax H3/Hailuo، مقاطع من 4–15 ثانية حتى جودة 2K مع الصوت؛ والخطط المدفوعة تتوسط أيضًا Veo 3.1 / Sora 2. الخطة المجان.' } },
  { slug: 'ideogram', name: 'Ideogram', category: 'image', monthlyUsd: 10, free: false, noCard: false, privacyNoted: false,
    desc: { en: 'AI image generator specialised in readable text inside images — posters, logos, packaging and social graphics.', fa: 'مولد تصویر هوش مصنوعی متخصص در متن خوانا داخل تصویر — پوستر، لوگو، بسته‌بندی و گرافیک شبکه‌های اجتماعی.', ar: 'مولّد صور بالذكاء الاصطناعي متخصص في النص المقروء داخل الصور — الملصقات والشعارات والتغليف ورسوم وسائل التواصل.' } },
  { slug: 'kling-ai', name: 'Kling AI', category: 'video', monthlyUsd: 6.99, free: true, noCard: false, privacyNoted: false,
    desc: { en: 'Text/image-to-video (and image) generation, Kling 3.0/4.0 models, up to 30s clips, 720p–4K, native audio on newer models.', fa: 'تولید ویدیو از متن و تصویر (و تصویر)، مدل‌های Kling 3.0/4.0، کلیپ‌ها تا 30 ثانیه، کیفیت 720p–4K و صدای بومی در مدل‌های جدیدتر.', ar: 'توليد فيديو من النص والصورة (وصور أيضًا)، بنماذج Kling 3.0/4.0، مقاطع حتى 30 ثانية، وجودة 720p–4K، وصوت أصلي في النماذج الأحدث.' } },
  { slug: 'leonardo-ai', name: 'Leonardo AI', category: 'image', monthlyUsd: 10, free: true, noCard: true, privacyNoted: false,
    desc: { en: 'AI image (and video) generator with 80+ models, fine controls, editing/upscaling and trainable personal styles; Canva-owned.', fa: 'مولد تصویر (و ویدیو) هوش مصنوعی با بیش از 80 مدل، کنترل‌های دقیق، ویرایش و ارتقای کیفیت و سبک‌های شخصی قابل آموزش؛ متعلق به Canva.', ar: 'مولّد صور (وفيديو) بالذكاء الاصطناعي بأكثر من 80 نموذجًا، وضوابط دقيقة، وتحرير وترقية جودة، وأساليب شخصية قابلة للتدريب؛ مملوك لـCanva.' } },
  { slug: 'luma-dream-machine', name: 'Luma', category: 'video', monthlyUsd: 25, free: false, noCard: false, privacyNoted: false,
    desc: { en: 'Ray3.2 video (5/10s, 1080p, HDR/EXR, up to 16 keyframes, no native audio) plus third-party Veo/Kling/Seedance in an agent/board workspace; "Dream.', fa: 'ویدیوی Ray3.2 (5/10 ثانیه، 1080p، HDR/EXR، تا 16 فریم کلیدی، بدون صدای بومی) به‌همراه Veo/Kling/Seedance شخص ثالث در فضای کاری عامل و بورد؛ «Dream Machi.', ar: 'فيديو Ray3.2 (5/10 ثوانٍ، 1080p، HDR/EXR، حتى 16 إطارًا رئيسيًا، من دون صوت أصلي) إضافة إلى Veo/Kling/Seedance من طرف ثالث في مساحة عمل وكيل ولوحة؛ و«Dr.' } },
  { slug: 'midjourney', name: 'Midjourney', category: 'image', monthlyUsd: 10, free: false, noCard: false, privacyNoted: false,
    desc: { en: 'AI image generator known for artistic quality, plus image-to-video; used on web or Discord.', fa: 'مولد تصویر هوش مصنوعی شناخته‌شده برای کیفیت هنری، به‌همراه تبدیل تصویر به ویدیو؛ در وب یا Discord استفاده می‌شود.', ar: 'مولّد صور بالذكاء الاصطناعي معروف بجودته الفنية، إضافة إلى تحويل الصورة إلى فيديو؛ يُستخدم على الويب أو Discord.' } },
  { slug: 'napkin-ai', name: 'Napkin AI', category: 'productivity', monthlyUsd: 9, free: true, noCard: false, privacyNoted: false,
    desc: { en: 'Turns your text into editable diagrams, flowcharts, mind maps, timelines and infographics; export PNG/SVG/PDF/PPT/Google Slides; slides beta + API. Free.', fa: 'متن شما را به نمودارها، فلوچارت‌ها، نقشه‌های ذهنی، خطوط زمانی و اینفوگرافیک‌های قابل ویرایش تبدیل می‌کند؛ خروجی PNG/SVG/PDF/PPT/Google Slides؛ اسلایدها.', ar: 'يحوّل نصك إلى مخططات ومخططات تدفق وخرائط ذهنية وخطوط زمنية وإنفوغرافيك قابلة للتحرير؛ تصدير PNG/SVG/PDF/PPT/Google Slides؛ الشرائح في مرحلة تجريبية + AP.' } },
  { slug: 'notion-ai', name: 'Notion AI', category: 'productivity', monthlyUsd: 20, free: false, noCard: false, privacyNoted: false,
    desc: { en: 'AI agent, meeting notes, enterprise search and writing help inside your Notion workspace.', fa: 'ایجنت هوش مصنوعی، یادداشت‌های جلسه، جست‌وجوی سازمانی و کمک به نوشتن، داخل فضای کاری Notion شما.', ar: 'وكيل ذكاء اصطناعي وملاحظات اجتماعات وبحث مؤسسي ومساعدة في الكتابة داخل مساحة عمل Notion الخاصة بك.' } },
  { slug: 'otter-ai', name: 'Otter.ai', category: 'productivity', monthlyUsd: 8.33, free: true, noCard: true, privacyNoted: false,
    desc: { en: 'Live meeting transcription, speaker ID, summaries/action items and AI Chat over Zoom/Teams/Meet, desktop/mobile recording, file imports.', fa: 'رونویسی زنده جلسه، شناسایی گوینده، خلاصه‌ها/اقدامات و AI Chat روی Zoom/Teams/Meet، ضبط دسکتاپ/موبایل، واردکردن فایل.', ar: 'نسخ مباشر للاجتماعات وتحديد المتحدث وملخصات/بنود عمل وAI Chat عبر Zoom/Teams/Meet، وتسجيل على سطح المكتب/الجوال، واستيراد ملفات.' } },
  { slug: 'perplexity', name: 'Perplexity', category: 'productivity', monthlyUsd: 20, free: true, noCard: false, privacyNoted: false,
    desc: { en: 'AI answer/search engine that answers with cited sources, plus Deep Research and a choice of frontier models on paid plans.', fa: 'موتور پاسخ/جست‌وجوی هوش مصنوعی که با منابع ارجاع‌شده پاسخ می‌دهد، به‌همراه Deep Research و انتخاب مدل‌های پیشرو در پلن‌های پولی.', ar: 'محرك إجابة/بحث بالذكاء الاصطناعي يجيب بمصادر موثقة، مع Deep Research واختيار نماذج رائدة في الخطط المدفوعة.' } },
  { slug: 'pika', name: 'Pika', category: 'video', monthlyUsd: 8, free: true, noCard: false, privacyNoted: false,
    desc: { en: 'Short AI video/image/audio multi-model platform (own Pika/H3 Flex models plus Kling, Seedance, Wan, ElevenLabs), Video Studio up to 30s.', fa: 'پلتفرم چندمدلی ویدیو/تصویر/صدای کوتاه هوش مصنوعی (مدل‌های اختصاصی Pika/H3 Flex به‌همراه Kling، Seedance، Wan، ElevenLabs)، Video Studio تا 30 ثانیه. نسخ.', ar: 'منصة متعددة النماذج لفيديو/صورة/صوت قصير بالذكاء الاصطناعي (نماذج Pika/H3 Flex الخاصة إضافة إلى Kling وSeedance وWan وElevenLabs)، وVideo Studio حتى 30.' } },
  { slug: 'recraft', name: 'Recraft', category: 'image', monthlyUsd: 10, free: true, noCard: true, privacyNoted: false,
    desc: { en: 'AI image + editable vector (SVG) generation and canvas editing for design — logos, icons, illustrations, mockups, custom styles; paid tiers add.', fa: 'تولید تصویر هوش مصنوعی + وکتور قابل ویرایش (SVG) و ویرایش روی بوم برای طراحی — لوگو، آیکن، تصویرسازی، موکاپ، سبک‌های سفارشی؛ سطوح پولی مدل‌های تصویر شخص.', ar: 'توليد صور بالذكاء الاصطناعي + متجهات قابلة للتحرير (SVG) وتحرير على لوحة للتصميم — شعارات وأيقونات ورسوم ونماذج وأنماط مخصصة؛ وتضيف المستويات المدفوعة ن.' } },
  { slug: 'replit', name: 'Replit', category: 'coding', monthlyUsd: 18, free: false, noCard: false, privacyNoted: false,
    desc: { en: 'Browser-based AI app builder + hosting — prompt, build, publish a web app without local setup.', fa: 'سازنده برنامه هوش مصنوعی مبتنی بر مرورگر + میزبانی — پرامپت بدهید، بسازید، برنامه وب را بدون راه‌اندازی محلی منتشر کنید.', ar: 'منشئ تطبيقات ذكاء اصطناعي في المتصفح + استضافة — اطلب، ابنِ، انشر تطبيق ويب دون إعداد محلي.' } },
  { slug: 'runway', name: 'Runway', category: 'video', monthlyUsd: 12, free: true, noCard: false, privacyNoted: false,
    desc: { en: 'AI video studio: text/image-to-video (Gen-4.5 and hosted third-party models), video editing, image, music/voice/sound generation.', fa: 'استودیوی ویدیوی هوش مصنوعی: متن/تصویر به ویدیو (Gen-4.5 و مدل‌های شخص ثالث میزبانی‌شده)، ویرایش ویدیو، تصویر، تولید موسیقی/صدا/افکت صوتی.', ar: 'استوديو فيديو بالذكاء الاصطناعي: نص/صورة إلى فيديو (Gen-4.5 ونماذج طرف ثالث مستضافة)، وتحرير فيديو وصور وتوليد موسيقى/صوت/مؤثرات صوتية.' } },
  { slug: 'suno', name: 'Suno', category: 'audio', monthlyUsd: 8, free: true, noCard: false, privacyNoted: false,
    desc: { en: 'AI music generator that creates complete songs with vocals from a text prompt or your own lyrics.', fa: 'تولیدکننده موسیقی هوش مصنوعی که از یک پرامپت متنی یا شعر خودتان آهنگ‌های کامل با آواز می‌سازد.', ar: 'مولّد موسيقى بالذكاء الاصطناعي يصنع أغاني كاملة بالغناء من مطالبة نصية أو كلماتك الخاصة.' } },
  { slug: 'v0-by-vercel', name: 'v0 by Vercel', category: 'coding', monthlyUsd: 30, free: true, noCard: false, privacyNoted: false,
    desc: { en: 'Prompt-to-React/Next.js UI and web app generator with Vercel deploy and GitHub sync.', fa: 'تولیدکننده رابط کاربری و برنامه وب React/Next.js از پرامپت، با استقرار Vercel و همگام‌سازی GitHub.', ar: 'مولّد واجهات وتطبيقات ويب React/Next.js من المطالبة، مع نشر Vercel ومزامنة GitHub.' } },
];

/** Trilingual category synonyms so «صدا» / «صوت» / "voice" all hit audio tools. */
const CATEGORY_KEYWORDS: Record<string, string> = {
  writing: 'writing text chat assistant نوشتن متن چت دستیار كتابة نص دردشة مساعد',
  image: 'image photo picture design art تصویر عکس طراحی هنر صورة صور تصميم فن',
  video: 'video film clip edit ویدیو فیلم تدوین فيديو مونتاج',
  audio: 'audio voice speech music sound song صدا گفتار موسیقی آهنگ صوت كلام موسيقى أغنية',
  coding: 'coding code programming developer app builder کدنویسی کد برنامه‌نویسی توسعه‌دهنده برمجة كود مطور',
  productivity: 'productivity meeting notes presentation search بهره‌وری جلسه یادداشت ارائه جستجو إنتاجية اجتماع ملاحظات عرض بحث',
};

export function aiToolHref(slug: string, locale: string): string {
  return locale === 'fa' ? `/ai-tools/fa/${slug}/` : locale === 'ar' ? `/ar/ai-tools/${slug}/` : `/ai-tools/${slug}/`;
}

export function aiToolsHubHref(locale: string): string {
  return locale === 'fa' ? '/ai-tools/fa/' : locale === 'ar' ? '/ar/ai-tools/' : '/ai-tools/';
}

/**
 * Unified-search match for AI tools: every query token must hit the
 * tool name, slug, category synonyms, or its description in any of
 * the three languages (so English names work from fa/ar UI and
 * «صدا»/«صوت» work from any UI). Exact/prefix name hits rank first.
 */
export function searchAiTools(rawQuery: string): AiTool[] {
  const query = normalizeText(rawQuery);
  if (!query) return [];
  const tokens = query.split(' ').filter(Boolean);
  const scored: Array<{ tool: AiTool; score: number }> = [];
  for (const tool of AI_TOOLS) {
    const haystack = normalizeText(
      [tool.name, tool.slug.replace(/-/g, ' '), tool.category, CATEGORY_KEYWORDS[tool.category] ?? '',
       'ai artificial intelligence هوش مصنوعی ذكاء اصطناعي',
       tool.desc.en, tool.desc.fa, tool.desc.ar].join(' '),
    );
    const joined = haystack.replace(/ /g, '');
    if (!tokens.every((token) => haystack.includes(token) || joined.includes(token.replace(/ /g, '')))) continue;
    const name = normalizeText(tool.name);
    let score = 0;
    if (name === query) score += 100;
    else if (name.startsWith(query)) score += 50;
    else if (name.includes(query)) score += 25;
    if (tool.free) score += 1;
    scored.push({ tool, score });
  }
  return scored.sort((a, b) => b.score - a.score || a.tool.name.localeCompare(b.tool.name)).map((s) => s.tool);
}
