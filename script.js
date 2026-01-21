// Script for Gesture Control & Particles

// ---------------- Configuration ----------------

let config = {
    scrollSpeed: 60,
    showDebugCamera: true,
    cards: {}
};

let MAX_SPEED = 60; // Dynamic, set in applyConfig

async function loadConfig() {
    // Try IndexedDB first
    try {
        if (typeof loadConfigFromDB !== 'undefined') {
            const dbStored = await loadConfigFromDB();
            if (dbStored) {
                config = { ...config, ...dbStored };
                return;
            }
        }
    } catch (e) { console.warn(e); }

    // Fallback LocalStorage
    try {
        const stored = localStorage.getItem('kapai_config');
        if (stored) config = { ...config, ...JSON.parse(stored) };
    } catch(e) { console.error(e); }
}

function applyConfig() {
    MAX_SPEED = config.scrollSpeed;
    
    // Toggle Debug Camera Visibility
    const canvas = document.querySelector('.output_canvas');
    if (canvas) {
        if (config.showDebugCamera !== false) { // Default true
            canvas.style.display = 'block';
        } else {
            canvas.style.display = 'none';
        }
    }

    // Apply Background Image if set
    if (config.backgroundImage) {
        document.body.style.backgroundImage = `url('${config.backgroundImage}')`;
        document.body.style.backgroundSize = "cover";
        document.body.style.backgroundPosition = "center";
        document.body.style.backgroundRepeat = "no-repeat";
        document.body.style.backgroundAttachment = "fixed"; 
    }

    // Apply Shared Card Back Cover if set
    if (config.cardBackImage) {
        const style = document.createElement('style');
        style.innerHTML = `
            .card-front {
                background-image: url('${config.cardBackImage}') !important;
                background-size: cover !important;
                background-repeat: no-repeat !important;
                background-position: center !important;
            }
        `;
        document.head.appendChild(style);
    }
}

function lerp(start, end, factor) {
    return start + (end - start) * factor;
}

// Adjust for 6 visible cards roughly on 1920px screen
// Total width needs to accommodate enough spacing
// We use 8 cards (DOM nodes) to ensure we cover the screen (8 * 300 = 2400 > 1920)
// With 10 Total Data items, this leaves 2 items in the "Reserve" at any time.
const CARD_COUNT = 8; 
const CARD_WIDTH = 240; // Matched CSS
// To fit 6 cards: 1920 / 6 = 320. 
const SPACING = 300; 
const TOTAL_WIDTH = CARD_COUNT * SPACING;

let currentScroll = 0;
let targetScroll = 0;
let isAutoScrolling = true; // Default to Auto Scroll ON
let isAutoScrollPausedByUser = false; // 用户是否手动暂停了自动滚动
const AUTO_SCROLL_SPEED = 2; // Pixels per frame approx

// Interaction State
let cursorX = 0;
let cursorY = 0;
// 🎯 新交互状态
let hoveredCardIndex = -1; // 当前悬停的卡牌索引
let activeCardIndex = -1; // 当前展示的卡牌索引（-1表示没有展示）
let selectedSlot = -1; // 选中的视频槽位（1, 2, 3）
let playingVideoCardIndex = -1; // 当前正在播放视频的卡牌索引（持续播放，不受展示状态影响）
let isPaused = false; // 视频是否暂停
let viewingCardIndex = -1; // 查看模式的卡牌索引（兼容旧代码）
let lastGesture = '';
let currentSmoothedGesture = 'UNKNOWN';
let lastRawGesture = 'UNKNOWN';
let gestureConfirmationCount = 0;
const GESTURE_CONFIRM_THRESHOLD = 3; // 手势确认帧数（3帧更稳定）

let lastActionTime = 0; // 最后一次动作的时间
const ACTION_DEBOUNCE = 300; // 动作防抖时间（毫秒）
let lastScrollToggleTime = 0; // 最后一次切换自动滚动的时间
const SCROLL_TOGGLE_DEBOUNCE = 1000; // 自动滚动切换防抖（1秒，避免误触）

// ---------------- Helper: Status Message ----------------
let statusTimeout = null;
function showStatus(text, duration = 2000) {
    statusMessage.innerText = text;
    statusMessage.style.opacity = 1;
    
    if (statusTimeout) clearTimeout(statusTimeout);
    
    statusTimeout = setTimeout(() => {
        statusMessage.style.opacity = 0;
        // Optional: clear text after fade out
        setTimeout(() => { if(statusMessage.style.opacity == 0) statusMessage.innerText = ""; }, 500);
    }, duration);
}

// ---------------- Helper: Subtitle Control ----------------
function showSubtitle(videoNumber) {
    if (subtitleText) {
        const subtitle = getSubtitle(videoNumber);
        if (subtitle) {
            subtitleText.innerText = subtitle;
            subtitleText.classList.add('show');
        }
    }
}

function hideSubtitle() {
    if (subtitleText) {
        subtitleText.classList.remove('show');
        setTimeout(() => {
            if (!subtitleText.classList.contains('show')) {
                subtitleText.innerText = '';
            }
        }, 300);
    }
}

// ---------------- DOM Elements ----------------
const videoElement = document.getElementsByClassName('input_video')[0];
const canvasElement = document.getElementsByClassName('output_canvas')[0];
const canvasCtx = canvasElement.getContext('2d');
const carousel = document.querySelector('.carousel');
const statusMessage = document.querySelector('.status-message');
const particlesCanvas = document.querySelector('.particles');
const particlesCtx = particlesCanvas.getContext('2d');
const cursorElement = document.querySelector('.cursor');

// Zone Indicator Elements
const zoneLeft = document.querySelector('.zone-left');
const zoneMiddle = document.querySelector('.zone-middle');
const zoneRight = document.querySelector('.zone-right');

// Subtitle Elements
const subtitleContainer = document.querySelector('.subtitle-container');
const subtitleText = document.querySelector('.subtitle-text');

// 字幕内容配置（根据视频编号，可通过管理端配置）
// 字幕从 config.cards[dataIndex].subtitle 中读取
function getSubtitle(videoNumber) {
    const dataIndex = videoNumber - 1; // videoNumber 1/2/3 对应 dataIndex 0/1/2
    if (config.cards && config.cards[dataIndex] && config.cards[dataIndex].subtitle) {
        return config.cards[dataIndex].subtitle;
    }
    // 默认字幕
    const defaultSubtitles = {
        1: "第一段视频内容",
        2: "第二段视频内容",
        3: "第三段视频内容"
    };
    return defaultSubtitles[videoNumber] || "";
}

// Create Collection Pile Target if not in HTML
let collectionPile = document.querySelector('.collection-pile');
if (!collectionPile) {
    collectionPile = document.createElement('div');
    collectionPile.className = 'collection-pile';
    collectionPile.innerText = "Deck";
    document.body.appendChild(collectionPile);
}

// ---------------- Particle System ----------------
let particles = [];
let explosionParticles = [];
const PARTICLE_COUNT = 150; // Increased

function resizeParticles() {
    particlesCanvas.width = window.innerWidth;
    particlesCanvas.height = window.innerHeight;
}
window.addEventListener('resize', resizeParticles);
resizeParticles();

class Particle {
    constructor(isExplosion = false, startX, startY, color) {
        this.isExplosion = isExplosion;
        this.reset(startX, startY, color);
    }
    
    reset(startX, startY, color) {
        if (this.isExplosion) {
            this.x = startX || window.innerWidth / 2;
            this.y = startY || window.innerHeight / 2;
            this.size = Math.random() * 8 + 2; // Bigger chunks
            // Explosion spread
            const angle = Math.random() * Math.PI * 2;
            const speed = Math.random() * 15 + 5; // Faster explosion
            this.speedX = Math.cos(angle) * speed;
            this.speedY = Math.sin(angle) * speed;
            this.friction = 0.92;
            this.alpha = 1;
            this.life = 60 + Math.random() * 40;
            this.color = color || '255, 215, 0'; // Gold default
            this.decay = 0.02;
        } else {
            // Background particles
            this.x = Math.random() * particlesCanvas.width;
            this.y = Math.random() * particlesCanvas.height;
            this.size = Math.random() * 2;
            this.speedX = (Math.random() - 0.5) * 0.5;
            this.speedY = (Math.random() - 0.5) * 0.5;
            this.alpha = Math.random() * 0.5 + 0.1;
            this.life = Math.random() * 100;
            this.color = '100, 200, 255'; // Cyan tint
            this.friction = 1;
            this.decay = 0;
        }
    }
    
    update() {
        this.x += this.speedX;
        this.y += this.speedY;
        this.speedX *= this.friction;
        this.speedY *= this.friction;
        
        if (this.isExplosion) {
            this.alpha -= this.decay;
            this.size *= 0.95;
        } else {
            this.life--;
             if (this.life < 0 || this.x < 0 || this.x > particlesCanvas.width || this.y < 0 || this.y > particlesCanvas.height) {
                this.reset();
            }
        }
    }
    
    draw() {
        if (this.alpha <= 0) return;
        particlesCtx.fillStyle = `rgba(${this.color}, ${this.alpha})`;
        particlesCtx.beginPath();
        particlesCtx.arc(this.x, this.y, this.size, 0, Math.PI * 2);
        particlesCtx.fill();
    }
}

function initParticles() {
    for (let i = 0; i < PARTICLE_COUNT; i++) {
        particles.push(new Particle(false));
    }
    animateParticles();
}

function spawnExplosion(x, y, color = '255, 215, 0') {
    // Intense burst
    for (let i = 0; i < 150; i++) {
        explosionParticles.push(new Particle(true, x, y, color));
    }
}

function animateParticles() {
    particlesCtx.clearRect(0, 0, particlesCanvas.width, particlesCanvas.height);
    
    // Background
    particles.forEach(p => {
        p.update();
        p.draw();
    });
    
    // Explosions
    for (let i = explosionParticles.length - 1; i >= 0; i--) {
        const p = explosionParticles[i];
        p.update();
        p.draw();
        if (p.alpha <= 0) {
            explosionParticles.splice(i, 1);
        }
    }
    
    requestAnimationFrame(animateParticles);
}

initParticles();

// ---------------- Card Setup ----------------
const TAROT_DATA = [
    { name: "The Fool", desc: "New beginnings, innocence, spontaneity." },
    { name: "The Magician", desc: "Manifestation, resourcefulness, power." },
    { name: "The High Priestess", desc: "Intuition, sacred knowledge, divine feminine." },
    { name: "The Empress", desc: "Femininity, beauty, nature, nurturing." },
    { name: "The Emperor", desc: "Authority, establishment, structure." },
    { name: "The Hierophant", desc: "Spiritual wisdom, religious beliefs." },
    { name: "The Lovers", desc: "Love, harmony, relationships, choices." },
    { name: "The Chariot", desc: "Control, willpower, success, action." },
    { name: "Strength", desc: "Strength, courage, persuasion, influence." },
    { name: "The Hermit", desc: "Soul-searching, introspection, being alone." }
];

// Deck Management (Unique Draw Logic with Recycling)
let reserveIndices = [];
let activeIndices = new Set();

function initDeck() {
    // Create an array of indices [0, 1, ... 9]
    let allIndices = Array.from({length: TAROT_DATA.length}, (_, i) => i);
    
    // Shuffle
    for (let i = allIndices.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [allIndices[i], allIndices[j]] = [allIndices[j], allIndices[i]];
    }
    
    // Clear state
    reserveIndices = allIndices;
    activeIndices.clear();
    
    console.log("Deck initialized. Total: " + TAROT_DATA.length);
}

function drawNextCardIndex() {
    if (reserveIndices.length === 0) {
        // Should not happen if we recycle correctly, but safety net:
        // If everything is on screen (unlikely with 10 total and 6 screen), return -1
        return -1;
    }
    // Take from the front of the queue (FIFO) for better rotation
    const index = reserveIndices.shift();
    activeIndices.add(index);
    return index;
}

function returnCardToDeck(index) {
    if (index === -1) return;
    activeIndices.delete(index);
    // Add to end of reserve
    reserveIndices.push(index);
}

async function initCards() {
    initDeck(); 
    carousel.innerHTML = '';

    const promises = [];

    for (let i = 0; i < CARD_COUNT; i++) {
        // 🎯 前3张卡牌固定为视频1/2/3（dataIndex 0/1/2）
        // 这样比1/2/3手势可以稳定选中管理端配置的视频
        let dataIndex;
        if (i < 3) {
            dataIndex = i; // 第1张=dataIndex 0, 第2张=dataIndex 1, 第3张=dataIndex 2
            // 从reserve中移除这个索引
            const idx = reserveIndices.indexOf(dataIndex);
            if (idx !== -1) {
                reserveIndices.splice(idx, 1);
            }
            activeIndices.add(dataIndex);
        } else {
            // 其他卡牌随机分配
            dataIndex = drawNextCardIndex();
        }
        
        const card = document.createElement('div');
        card.className = 'card';
        card.dataset.index = i; // DOM slot index
        card.dataset.dataIndex = dataIndex; // Track the content index
        
        const cardInner = document.createElement('div');
        cardInner.className = 'card-inner';
        
        const faceFront = document.createElement('div');
        faceFront.className = 'card-face card-front';
        
        const faceBack = document.createElement('div');
        faceBack.className = 'card-face card-back';
        
        cardInner.appendChild(faceFront);
        cardInner.appendChild(faceBack);
        card.appendChild(cardInner);
        
        carousel.appendChild(card);
        
        // 异步加载卡牌内容
        promises.push(updateCardContent(faceBack, dataIndex, i));
    }
    
    // 等待所有卡牌内容加载完成
    await Promise.all(promises);
}

// Helper to fill card content
async function updateCardContent(faceBackElement, dataIndex, slotIndex) {
    if (dataIndex === -1) {
        // Empty Slot / End of Deck
        faceBackElement.innerHTML = `
            <div class="card-image-placeholder" style="opacity:0.3;">
                <div style="font-size: 3rem; color: #555;">∅</div>
            </div>
            <h3 style="color:#555;">Empty</h3>
            <p style="color:#555;">No more cards</p>
        `;
        faceBackElement.parentElement.parentElement.classList.add('empty');
        return;
    }
    
    faceBackElement.parentElement.parentElement.classList.remove('empty');
    const data = TAROT_DATA[dataIndex];
    
    // Check for custom image in config
    const cardData = config.cards && config.cards[dataIndex];
    let customImage = cardData && cardData.image;
    
    // 如果有fileKey，从IndexedDB加载Blob
    if (cardData && cardData.fileKey) {
        try {
            const fileData = await loadFileFromDB(cardData.fileKey);
            if (fileData) {
                customImage = fileData.url; // 使用Blob URL
            }
        } catch (e) {
            console.error(`加载卡牌文件失败: ${dataIndex}`, e);
        }
    }
    
    if (customImage) {
        let visualContent = '';
        
        // 检查是否是视频
        const fileInfo = cardData && cardData.fileInfo;
        const isVideo = customImage.startsWith('data:video') || 
                       customImage.startsWith('blob:') ||
                       (fileInfo && fileInfo.type && fileInfo.type.startsWith('video/'));
        
        // Custom Image/Video replaces content entirely (like a full card art)
        if (isVideo) {
            // 使用 contain 模式完整显示横屏视频
            // 关键优化：preload="none" 不预加载，减少卡顿；只在播放时加载
            visualContent = `<video src="${customImage}" loop muted playsinline preload="none" style="position:absolute; top:0; left:0; width:100%; height:100%; object-fit:contain; z-index: 1; border-radius: 12px; background: #000;"></video>`;
        } else {
            visualContent = `<div style="position:absolute; top:0; left:0; width:100%; height:100%; background: url('${customImage}') center/cover no-repeat; z-index: 1; border-radius: 12px;"></div>`;
        }

        faceBackElement.innerHTML = visualContent;
    } else {
        // Default Placeholder
        const visualContent = `
            <div class="card-image-placeholder">
                <div style="font-size: 3rem; color: #555;">${['☀','☾','★','⚔','⚖','⚗','⚜','⚓','⚡','☘'][dataIndex%10]}</div>
            </div>
        `;
        
        const contentHtml = `
            ${visualContent}
            <h3>${data.name}</h3>
            <p>${data.desc}</p>
        `;
        
        faceBackElement.innerHTML = contentHtml;
    }
}

function updateCarousel() {
    // Auto Scroll Logic
    // 🎯 只在没有播放视频且用户没有手动暂停时自动滚动
    if (isAutoScrolling && playingVideoCardIndex === -1 && !isAutoScrollPausedByUser) {
        targetScroll += AUTO_SCROLL_SPEED;
    }

    // Smooth interpolation for scroll
    currentScroll += (targetScroll - currentScroll) * 0.15;
    
    // Note: We don't filter out collected cards anymore because they are recycled
    const cards = document.querySelectorAll('.card'); 
    
    const centerX = window.innerWidth / 2;
    // const centerY = window.innerHeight / 2; // Unused
    const interactionX = cursorX;
    
    const isAnyCardHovered = hoveredCardIndex !== -1;
    
    // 🎯 清除之前的悬停检测（只在非选择状态时）
    if (selectedSlot === -1 && playingVideoCardIndex === -1) {
        hoveredCardIndex = -1; // 每帧重置，让下面重新检测
    }

    cards.forEach((card) => {
        // Skip card if it's currently animating the "annihilated" clone (this logic is handled in collectCard mostly)
        // Actually, we just keep updating it.
        
        const i = parseInt(card.dataset.index);

        // Safety Clean-up: If this card is Flipped but NOT active and NOT collecting, close it.
        // This fixes bugs where cards get stuck open if hand tracking is lost/glitched.
        // UPDATE: If it is in 'viewing' or 'paused' mode, we ALLOW it to stay open even if not active.
        const isPausedCard = card.classList.contains('paused');
        // 🎯 如果是暂停的视频卡牌（playingVideoCardIndex且isPaused），必须保持翻牌状态
        const isPausedVideoCard = (i === playingVideoCardIndex && isPaused);
        
        // 🔍 调试：检查暂停卡牌状态
        if (isPausedCard || isPausedVideoCard) {
            const hadFlippedBefore = card.classList.contains('flipped');
            card.classList.add('flipped');
            if (!hadFlippedBefore) {
                console.log(`🔍 [updateCarousel] 卡牌${i}是暂停状态，强制添加flipped类. isPausedCard=${isPausedCard}, isPausedVideoCard=${isPausedVideoCard}, playingVideoCardIndex=${playingVideoCardIndex}, isPaused=${isPaused}`);
            }
        }
        
        // 只在非暂停状态下清理未激活的flipped卡牌
        if (card.classList.contains('flipped') && i !== activeCardIndex && !card.isCollecting && !card.classList.contains('viewing') && !isPausedCard && !isPausedVideoCard) {
            card.classList.remove('flipped');
            console.log(`🔍 [updateCarousel] 卡牌${i}清理flipped状态. activeCardIndex=${activeCardIndex}, isPausedCard=${isPausedCard}, isPausedVideoCard=${isPausedVideoCard}`);
        }
        
        // Calculate position based on Scroll
        // We want infinite loop logic
        const basePos = i * SPACING;
        let pos = basePos + currentScroll;
        
        const wrappedPos = ((pos % TOTAL_WIDTH) + TOTAL_WIDTH) % TOTAL_WIDTH;
        
        let x = wrappedPos;
        // Center the wrap around logic
        if (x > TOTAL_WIDTH / 2) {
            x -= TOTAL_WIDTH;
        }
        
        const distanceToCenter = Math.abs(x);
        
        // Target Values Calculation
        let targetScale = Math.max(0.6, 1.1 - (distanceToCenter / 800)); 
        let targetZIndex = Math.round(100 - (distanceToCenter / 10));
        let targetOpacity = Math.max(0.2, 1 - (distanceToCenter / 1000));
        let targetY = 0; // Default vertical position

        // Force hide if collecting/recycling
        if (card.isCollecting) {
            targetOpacity = 0;
            targetScale *= 0.8; // Shrink slightly while hidden
        }

        // Interaction Check (Cursor)
        const cardScreenX = centerX + x;
        const hitWidth = 200; // 缩小检测范围
        
        // 🎯 悬停检测（只在没有选择视频且距离中心很近时）
        if (selectedSlot === -1 && playingVideoCardIndex === -1) {
            const isInHitArea = Math.abs(cursorX - cardScreenX) < hitWidth / 2 && 
                               Math.abs(cursorY - window.innerHeight * 0.5) < 180;
            // 只检测距离中心最近的卡牌（前3名）
            if (isInHitArea && distanceToCenter < 250) {
                hoveredCardIndex = i;
            }
        }
        
        // 🎯 新逻辑：判断是否应该高亮
        const isActive = (activeCardIndex === i); // 正在展示
        const isHovered = (hoveredCardIndex === i); // 被悬停/选中
        // 🎯 暂停的视频卡牌：保持翻牌但缩小显示
        const isPausedVideo = (i === playingVideoCardIndex && isPaused);
        const shouldHighlight = isActive || isHovered || isPausedVideo;

        if (shouldHighlight) {
            card.classList.add('hovered');
            
            // 🎯 暂停的视频卡牌：缩小但保持翻牌
            if (isPausedVideo) {
                // 暂停状态：缩小显示，但保持翻牌
                targetY = -window.innerHeight * 0.05; // 轻微上浮
                targetZIndex += 200; // 保持在前景
                targetOpacity = 1;
                targetScale = 1.2; // 缩小到合适大小（不是全屏）
            }
            // 🎯 激活状态：正常放大显示
            else if (isActive) {
                // 🎯 展示状态：大幅放大
                targetY = -window.innerHeight * 0.1; // Float up
                targetZIndex += 300; // Bring to front
                targetOpacity = 1;
                
                // 检查是否包含视频
                const hasVideo = card.querySelector('video') !== null;
                
                if (hasVideo) {
                    // 视频卡牌：全屏显示
                    const targetWidth = window.innerWidth * 0.95;
                    const targetHeight = window.innerHeight * 0.95;
                    const scaleByWidth = targetWidth / 240;
                    const scaleByHeight = targetHeight / 380;
                    targetScale = Math.min(scaleByWidth, scaleByHeight);
                } else {
                    // 非视频卡牌：大幅放大
                    const targetHeight = window.innerHeight * 0.75;
                    targetScale = targetHeight / 380;
                }
            } else if (isHovered) {
                // 🎯 悬停状态：稍微突出显示（准备翻牌）
                targetY = -window.innerHeight * 0.05; // 轻微上浮
                targetZIndex += 150; // Above others
                targetOpacity = 1;
                targetScale = Math.max(targetScale, 1.15); // 轻微放大，不要太大
            }

        } else {
            card.classList.remove('hovered');
            if (hoveredCardIndex === i) hoveredCardIndex = -1;
            
            // Dim background cards if one is selected
            if (isAnyCardHovered) {
                targetOpacity *= 0.3; // Significantly dim others
                targetScale *= 0.9; // Shrink others slightly more
                targetY = 20; // Sink others slightly
            }
        }

        // --- Smooth Interpolation State ---
        if (!card.visual) {
            card.visual = {
                scale: targetScale,
                opacity: targetOpacity,
                x: x,
                y: targetY
            };
        }

        // Lerp values
        // Use a slightly slower factor (0.1) for smooth "process" effect
        card.visual.scale = lerp(card.visual.scale, targetScale, 0.1);
        card.visual.opacity = lerp(card.visual.opacity, targetOpacity, 0.1);
        card.visual.y = lerp(card.visual.y, targetY, 0.1);
        card.visual.x = x; // X is usually tied to scroll, which is already smoothed, but we can assign directly

        // Apply Styles
        card.style.transform = `translate(${x}px, ${card.visual.y}px) scale(${card.visual.scale})`;
        card.style.zIndex = targetZIndex; // zIndex snaps (integers)
        card.style.opacity = card.visual.opacity;
        
        // 🎯 最终检查：暂停的卡牌必须保持flipped状态（在应用样式后再次确认）
        if (isPausedCard || isPausedVideoCard) {
            const hadFlipped = card.classList.contains('flipped');
            card.classList.add('flipped');
            
            // 🔍 调试：检查DOM结构和CSS应用情况
            if (!hadFlipped || Math.random() < 0.01) { // 第一次或随机1%的概率输出
                const cardInner = card.querySelector('.card-inner');
                const hasCardInner = !!cardInner;
                if (hasCardInner) {
                    const computedTransform = window.getComputedStyle(cardInner).transform;
                    const hasFlippedClass = card.classList.contains('flipped');
                    const hasPausedClass = card.classList.contains('paused');
                    console.log(`🔍 [DOM检查] 卡牌${i}: flipped类=${hasFlippedClass}, paused类=${hasPausedClass}, card-inner存在=${hasCardInner}, computed transform=${computedTransform}`);
                    
                    // matrix3d(-1, ...) 就是 rotateY(180deg) 的正确表示，不需要警告
                    // 只在第一次添加flipped时输出一次
                    if (!hadFlipped) {
                        const cardBack = card.querySelector('.card-back');
                        const hasVideo = cardBack ? cardBack.querySelector('video') !== null : false;
                        console.log(`🔍 [暂停状态检查] 卡牌${i}添加flipped: 有video=${hasVideo}, transform=${computedTransform}`);
                    }
                } else {
                    console.error(`❌ [ERROR] 卡牌${i}缺少.card-inner元素！`);
                }
            }
        }
        
        // Dynamic filter for depth
        if (!shouldHighlight && isAnyCardHovered) {
            card.style.filter = `blur(3px) brightness(0.5)`;
        } else {
            card.style.filter = `none`;
        }
        
        // 🎯 视觉提示：正在播放视频的卡牌添加发光边框
        if (i === playingVideoCardIndex && !isActive) {
            card.style.boxShadow = `0 0 30px 5px rgba(0, 255, 255, 0.8), 0 0 60px 10px rgba(0, 200, 255, 0.4)`;
            card.style.border = '2px solid rgba(0, 255, 255, 0.8)';
        } else if (!shouldHighlight) {
            card.style.boxShadow = ``;
            card.style.border = '';
        }
        
        // 🎯 视频播放控制优化：独立播放选中的视频，支持暂停状态
        const video = card.querySelector('video');
        if (video) {
            // 判断这张卡牌是否应该播放视频
            const isPlayingCard = (i === playingVideoCardIndex);
            
            // 🎯 如果全屏播放器存在，卡牌上的视频应该停止播放（避免重复播放）
            const hasFullscreen = fullscreenVideoOverlay !== null;
            
            if (isPlayingCard && !isPaused && !hasFullscreen) {
                // 这是选中播放的卡牌，且未暂停，且没有全屏播放器，持续播放
                video.muted = false; // 启用声音
                video.volume = 1.0; // 最大音量
                if (video.paused) {
                    video.play().catch(e => {
                        console.log('视频播放被阻止:', e);
                    });
                }
            } else {
                // 不是选中的卡牌，或者是暂停状态，或者有全屏播放器，停止播放并静音
                video.muted = true; // 静音
                if (!video.paused) {
                    video.pause();
                }
            }
        }
    });
    
    requestAnimationFrame(updateCarousel);
}

// ---------------- Helper Functions ----------------

// 🎯 根据素材编号选择卡牌（1=第1号素材, 2=第2号素材, 3=第3号素材）
// 素材编号对应 dataIndex（0, 1, 2）
function selectCardByMaterialNumber(materialNumber) {
    // materialNumber: 1, 2, 3
    // dataIndex: 0, 1, 2
    const targetDataIndex = materialNumber - 1;
    
    const cards = document.querySelectorAll('.card');
    
    console.log(`🔍 查找素材${materialNumber} (dataIndex=${targetDataIndex})`);
    
    // 查找对应dataIndex的卡牌
    for (let card of cards) {
        const dataIndex = parseInt(card.dataset.dataIndex);
        console.log(`  - 卡牌 DOM索引${card.dataset.index}, dataIndex=${dataIndex}`);
        if (dataIndex === targetDataIndex) {
            console.log(`  ✅ 找到! DOM索引=${card.dataset.index}`);
            return parseInt(card.dataset.index); // 返回DOM索引
        }
    }
    
    console.log(`  ❌ 未找到素材${materialNumber}`);
    
    return -1; // 未找到，不返回默认值
}

// 洗牌函数
function shuffleCards() {
    console.log('🎴 洗牌中...');
    // 重新初始化牌组
    initDeck();
    
    // 重新分配卡牌内容
    const cards = document.querySelectorAll('.card');
    cards.forEach(async (card, index) => {
        const slotIndex = parseInt(card.dataset.index);
        let newDataIndex;
        
        // 🎯 前3张卡牌固定为视频1/2/3（dataIndex 0/1/2）
        if (index < 3) {
            newDataIndex = index; // 第1张=0, 第2张=1, 第3张=2
            // 从reserve中移除这个索引
            const idx = reserveIndices.indexOf(newDataIndex);
            if (idx !== -1) {
                reserveIndices.splice(idx, 1);
            }
            activeIndices.add(newDataIndex);
        } else {
            // 其他卡牌随机分配
            newDataIndex = drawNextCardIndex();
        }
        
        card.dataset.dataIndex = newDataIndex;
        
        const faceBack = card.querySelector('.card-back');
        await updateCardContent(faceBack, newDataIndex, slotIndex);
    });
    
    // 清除播放状态
    playingVideoCardIndex = -1;
    
    // 🎯 隐藏字幕
    hideSubtitle();
    
    showStatus('🎴 洗牌完成！', 2000);
}

// ---------------- Interaction Logic ----------------

// 全屏视频播放器
let fullscreenVideoOverlay = null;

function showFullscreenVideo(videoSrc) {
    // 创建全屏覆盖层
    if (fullscreenVideoOverlay) {
        fullscreenVideoOverlay.remove();
    }
    
    fullscreenVideoOverlay = document.createElement('div');
    fullscreenVideoOverlay.className = 'fullscreen-video-overlay';
    fullscreenVideoOverlay.style.cssText = `
        position: fixed;
        top: 0;
        left: 0;
        width: 100vw;
        height: 100vh;
        background: rgba(0, 0, 0, 0.95);
        z-index: 10000;
        display: flex;
        flex-direction: column;
        align-items: center;
        justify-content: center;
    `;
    
    // 添加关闭提示
    const hint = document.createElement('div');
    hint.style.cssText = `
        position: absolute;
        top: 20px;
        color: rgba(255, 255, 255, 0.7);
        font-size: 1.2rem;
        text-shadow: 0 2px 4px rgba(0,0,0,0.8);
        pointer-events: none;
        z-index: 10001;
    `;
    hint.innerText = '握拳✊暂停保持翻牌 | ESC键关闭 | 大拇指👍停止 | 小拇指🤙回收 / Fist to pause | ESC | Thumb stop | Pinky collect';
    
    const video = document.createElement('video');
    video.src = videoSrc;
    video.loop = true;
    video.autoplay = true;
    video.muted = false;
    video.volume = 1.0;
    video.controls = true; // 显示控制栏
    video.style.cssText = `
        width: 95vw;
        height: 95vh;
        object-fit: contain;
    `;
    
    fullscreenVideoOverlay.appendChild(hint);
    fullscreenVideoOverlay.appendChild(video);
    document.body.appendChild(fullscreenVideoOverlay);
    
    video.play().catch(e => console.log("Fullscreen video play error", e));
    
    // 点击覆盖层关闭全屏
    fullscreenVideoOverlay.addEventListener('click', (e) => {
        if (e.target === fullscreenVideoOverlay) {
            closeFullscreenVideo();
        }
    });
    
    // 3秒后淡出提示
    setTimeout(() => {
        if (hint && hint.parentElement) {
            hint.style.transition = 'opacity 0.5s';
            hint.style.opacity = '0';
        }
    }, 3000);
}

function closeFullscreenVideo() {
    if (fullscreenVideoOverlay) {
        fullscreenVideoOverlay.remove();
        fullscreenVideoOverlay = null;
    }
}

// ESC键关闭全屏视频并暂停
document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && fullscreenVideoOverlay) {
        closeFullscreenVideo();
        
        // 🎯 关闭全屏时自动暂停
        if (playingVideoCardIndex !== -1 && !isPaused) {
            isPaused = true;
            const cards = document.querySelectorAll('.card');
            cards.forEach(c => {
                if (parseInt(c.dataset.index) === activeCardIndex) {
                    c.classList.remove('flipped');
                    c.classList.remove('hovered');
                }
            });
            activeCardIndex = -1;
            hideSubtitle();
            showStatus('⏸️ 全屏已关闭并暂停（张开手继续）', 2000);
        }
    }
});

// Recycle method to avoid gaps and ensure unique cards
async function recycleCard(card) {
    // 1. Reset Interaction States
    const cardIndex = parseInt(card.dataset.index);
    card.classList.remove('flipped');
    card.classList.remove('hovered');
    card.classList.remove('viewing'); // Reset viewing mode
    card.classList.remove('paused'); // Reset paused mode
    
    // Clear viewing mode if this card was in viewing mode
    if (viewingCardIndex === cardIndex) {
        viewingCardIndex = -1;
    }
    
    // 🎯 清除播放状态（如果是当前播放的卡牌）
    if (playingVideoCardIndex === cardIndex) {
        playingVideoCardIndex = -1;
        isPaused = false;
        hideSubtitle(); // 隐藏字幕
        console.log('🔇 停止播放视频（卡牌回收）');
    }
    
    // 关闭全屏视频（如果当前卡牌有视频）
    const video = card.querySelector('video');
    if (video) {
        closeFullscreenVideo();
    }
    
    // 2. Recycle the OLD card back to deck
    const oldDataIndex = parseInt(card.dataset.dataIndex);
    const slotIndex = parseInt(card.dataset.index);
    
    // 🎯 判断是否是前3张卡牌（固定视频1/2/3）
    let nextDataIndex;
    if (slotIndex < 3) {
        // 前3张卡牌保持固定的dataIndex
        nextDataIndex = slotIndex; // slot 0 -> dataIndex 0, slot 1 -> dataIndex 1, slot 2 -> dataIndex 2
        
        // 只有当oldDataIndex不等于nextDataIndex时，才回收旧的
        if (!isNaN(oldDataIndex) && oldDataIndex !== nextDataIndex) {
            returnCardToDeck(oldDataIndex);
        }
        
        // 确保nextDataIndex被标记为使用中
        if (!activeIndices.has(nextDataIndex)) {
            const idx = reserveIndices.indexOf(nextDataIndex);
            if (idx !== -1) {
                reserveIndices.splice(idx, 1);
            }
            activeIndices.add(nextDataIndex);
        }
    } else {
        // 其他卡牌正常回收和抽取
        if (!isNaN(oldDataIndex)) {
            returnCardToDeck(oldDataIndex);
        }
        nextDataIndex = drawNextCardIndex();
    }
    
    // Update data attribute
    card.dataset.dataIndex = nextDataIndex;

    const faceBack = card.querySelector('.card-back');
    
    // 4. Update Content (异步)
    await updateCardContent(faceBack, nextDataIndex, slotIndex);
    
    // If deck is empty, card visual style is handled by updateCardContent (adds .empty class)
    // We just need to ensure it fades back in
}

function collectCard(card) {
    if (card.isCollecting) return; // Prevent double trigger
    card.isCollecting = true;

    // Clear viewing mode if this card was in viewing mode
    const cardIndex = parseInt(card.dataset.index);
    if (viewingCardIndex === cardIndex) {
        viewingCardIndex = -1;
    }
    
    // 🎯 清除播放状态（如果是当前播放的卡牌）
    if (playingVideoCardIndex === cardIndex) {
        playingVideoCardIndex = -1;
        isPaused = false;
        hideSubtitle(); // 隐藏字幕
        console.log('🔇 停止播放视频（卡牌收集）');
    }

    // Stop video if playing and close fullscreen
    const video = card.querySelector('video');
    if (video) {
        video.pause();
        closeFullscreenVideo(); // 关闭全屏视频
    }

    // 1. Create a "Ghost" clone for the visual animation
    const rect = card.getBoundingClientRect();
    const clone = card.cloneNode(true);
    
    // Style the clone to match exact screen position
    clone.style.position = 'fixed';
    clone.style.left = rect.left + 'px';
    clone.style.top = rect.top + 'px';
    clone.style.width = rect.width + 'px';
    clone.style.height = rect.height + 'px';
    clone.style.transform = 'none'; // Clone has computed layout, remove transform
    clone.style.zIndex = '9999';
    clone.style.margin = '0';
    clone.classList.add('annihilated'); // Trigger dissolve effects if CSS handles it
    
    document.body.appendChild(clone);

    // 2. Effects
    const centerX = rect.left + rect.width / 2;
    const centerY = rect.top + rect.height / 2;
    spawnExplosion(centerX, centerY, '255, 255, 255'); 
    spawnExplosion(centerX, centerY, '255, 215, 0');

    // 3. Animate Clone to Deck
    setTimeout(() => {
        const pileRect = collectionPile.getBoundingClientRect();
        clone.classList.remove('annihilated');
        clone.classList.add('collected'); // trigger shrink/move css
        
        // Manual transition if CSS class 'collected' isn't sufficient for fixed pos
        clone.style.transition = 'all 0.8s ease';
        clone.style.left = (pileRect.left + 10) + 'px';
        clone.style.top = (pileRect.top + 10) + 'px';
        clone.style.width = '60px';
        clone.style.height = '100px';
        clone.style.opacity = '0'; // Fade out eventually
        
        setTimeout(() => {
            clone.remove(); // Cleanup clone
        }, 1000);
    }, 400);

    // 4. Recycle the Original Card immediately (Fill the gap)
    // We hide it briefly so it looks like it disappeared, then reappears as new card
    card.style.opacity = '0';
    setTimeout(() => {
        recycleCard(card);
        card.isCollecting = false;
        // It will fade back in due to updateCarousel logic (targetOpacity)
    }, 200);
}

function flipCard(cardIndex) {
    const cards = document.querySelectorAll('.card');
    let targetCard = null;
    
    cards.forEach(card => {
        if (parseInt(card.dataset.index) === cardIndex) {
            targetCard = card;
        }
    });
    
    if (targetCard) {
        // ALWAYS set as active when interacted with, so we can detect release/collect logic
        activeCardIndex = cardIndex;

        // Flip to show content
        if (!targetCard.classList.contains('flipped')) {
            targetCard.classList.add('flipped');
            
            // 🎯 如果是视频，打开全屏播放
            const video = targetCard.querySelector('video');
            if (video) {
                showFullscreenVideo(video.src);
            }
        }
    }
}

// ---------------- MediaPipe Hands Setup ----------------

let pinchState = false;

// Helper: Determine Gesture - 新手势系统
function getGesture(landmarks) {
    const wrist = landmarks[0];
    
    // Finger Indices
    // Index: 8 (Tip), 6 (PIP)
    // Middle: 12 (Tip), 10 (PIP)
    // Ring: 16 (Tip), 14 (PIP)
    // Pinky: 20 (Tip), 18 (PIP)
    const fingerIndices = [
        { tip: 8, pip: 6, name: 'index' },
        { tip: 12, pip: 10, name: 'middle' },
        { tip: 16, pip: 14, name: 'ring' },
        { tip: 20, pip: 18, name: 'pinky' }
    ];

    let extended = [];
    
    // Check if each finger is extended (使用更严格的判断)
    fingerIndices.forEach(({tip, pip}) => {
        const t = landmarks[tip];
        const p = landmarks[pip];
        
        const dTip = Math.hypot(t.x - wrist.x, t.y - wrist.y);
        const dPip = Math.hypot(p.x - wrist.x, p.y - wrist.y);
        
        // 🎯 增加阈值，使判断更严格，避免误识别
        const threshold = 0.05; // 5%的容错空间
        extended.push(dTip > dPip * (1 + threshold));
    });
    
    // extended: [Index, Middle, Ring, Pinky]
    const [index, middle, ring, pinky] = extended;
    const count = extended.filter(Boolean).length;

    // Hand Scale
    const middleMCP = landmarks[9];
    const handSize = Math.hypot(middleMCP.x - wrist.x, middleMCP.y - wrist.y);

    // Thumb Analysis
    const thumbTip = landmarks[4];
    const indexMCP = landmarks[5];
    const pinkyMCP = landmarks[17];

    // Check if Thumb is extended (away from palm)
    const thumbIndexDist = Math.hypot(thumbTip.x - indexMCP.x, thumbTip.y - indexMCP.y);
    const thumbRatio = thumbIndexDist / handSize;
    const isThumbExtended = thumbRatio > 0.25;
    
    // 🎯 简化大拇指检查：只要大拇指伸出且4指收起即可
    // 不再要求方向（避免识别困难）
    
    // 调试：输出大拇指状态（每30帧输出一次，避免刷屏）
    if (Math.random() < 0.033) {
        console.log(`🔍 大拇指检测: 距离=${thumbRatio.toFixed(2)}, 伸展=${isThumbExtended}, 4指收起=${count === 0}`);
    }

    // 🎯 手势识别顺序：先检查具体的数字手势（1/2/3），避免被其他手势误识别
    
    // 👌 OK手势: 大拇指和食指形成圆圈，其他三指伸展（优先级最高，因为很明确）
    const indexTip = landmarks[8];
    const okDist = Math.hypot(thumbTip.x - indexTip.x, thumbTip.y - indexTip.y);
    const okRatio = okDist / handSize;
    const isOK = okRatio < 0.15 && middle && ring && pinky;
    
    if (isOK) {
        return 'OK'; // OK手势
    }
    
    // 🖐️ 五指张开 (OPEN): 4个或更多手指伸展（优先检查，避免被2/3误识别）
    if (count >= 4) {
        return 'OPEN';
    }
    
    // 🤟 比3 (THREE): 严格只有食指、中指、无名指伸展（count必须正好是3）
    if (count === 3 && index && middle && ring && !pinky) {
        return 'THREE';
    }
    
    // ✌️ 比2 (TWO): 严格只有食指和中指伸展（count必须正好是2）
    if (count === 2 && index && middle && !ring && !pinky) {
        return 'TWO';
    }
    
    // ☝️ 比1 (ONE): 严格只有食指伸展（count必须正好是1）
    if (count === 1 && index && !middle && !ring && !pinky) {
        return 'ONE';
    }
    
    // 🤙 比小拇指 (PINKY): 只有小指伸展，其他收起（回收手势）
    if (count === 1 && !index && !middle && !ring && pinky && !isThumbExtended) {
        return 'PINKY'; // 回收手势
    }
    
    // 🤙 比6 (SHAKA): 大拇指和小指伸展，其他收起
    if (count === 1 && isThumbExtended && !index && !middle && !ring && pinky) {
        return 'SHAKA'; // 比6手势
    }
    
    // ✊ 握拳 (FIST): 所有手指收起（优先检查，避免被THUMB_UP误识别）
    // 如果所有手指都收起，优先认为是握拳，而不是大拇指手势
    if (count === 0) {
        // 🔍 调试：如果条件接近但未满足，输出信息
        if (Math.random() < 0.033) { // 每30帧输出一次
            console.log(`🔍 [手势识别] 所有手指收起 (count=0): isThumbExtended=${isThumbExtended}, thumbRatio=${thumbRatio.toFixed(2)}`);
        }
        // 即使大拇指稍微伸出，也优先识别为FIST（握拳暂停）
        // 只有当大拇指明显伸出（thumbRatio > 0.40）时才认为是THUMB_UP
        if (thumbRatio <= 0.40) {
            return 'FIST';
        }
    }
    
    // 👍 大拇指 (THUMB_UP): 大拇指明显伸出，其他收起（降低优先级，避免误触）
    if (thumbRatio > 0.40 && count === 0) { // 提高阈值到0.40，避免握拳时误识别
        return 'THUMB_UP';
    }
    
    return 'UNKNOWN';
}

function onResults(results) {
    // Debug: Draw landmarks
    canvasCtx.save();
    canvasCtx.clearRect(0, 0, canvasElement.width, canvasElement.height);
    
    // Draw the video frame
    canvasCtx.drawImage(results.image, 0, 0, canvasElement.width, canvasElement.height);
    
    if (results.multiHandLandmarks && results.multiHandLandmarks.length > 0) {
        const landmarks = results.multiHandLandmarks[0];
        
        // Draw Skeleton
        drawConnectors(canvasCtx, landmarks, HAND_CONNECTIONS, {color: '#00FF00', lineWidth: 2});
        drawLandmarks(canvasCtx, landmarks, {color: '#FF0000', lineWidth: 1, radius: 3});
        
        // Landmarks
        const indexTip = landmarks[8];
        const wrist = landmarks[0];
        const middleBase = landmarks[9];
        
        // --- 1. Vertical Lock Cursor ---
        // Lock Y to center of screen (where cards are)
        // Map X from 0-1 to screen width, flip horizontally for mirror effect
        const screenX = (1 - indexTip.x) * window.innerWidth; 
        const screenY = window.innerHeight * 0.5; // FIXED Y at 50% height
        
        cursorX = screenX;
        cursorY = screenY;
        
        cursorElement.style.transform = `translate(${screenX}px, ${screenY}px)`;
        cursorElement.style.opacity = '1';
        
        // 🎯 更新区域指示器高亮
        const screenWidth = window.innerWidth;
        if (zoneLeft && zoneMiddle && zoneRight) {
            zoneLeft.classList.remove('active');
            zoneMiddle.classList.remove('active');
            zoneRight.classList.remove('active');
            
            if (screenX < screenWidth * 0.33) {
                zoneLeft.classList.add('active');
            } else if (screenX < screenWidth * 0.67) {
                zoneMiddle.classList.add('active');
            } else {
                zoneRight.classList.add('active');
            }
        }

        // --- 2. Gesture Detection ---
        const rawGesture = getGesture(landmarks);
        
        // Smoothing / Debouncing
        if (rawGesture === lastRawGesture) {
            gestureConfirmationCount++;
        } else {
            gestureConfirmationCount = 0;
            lastRawGesture = rawGesture;
        }

        let gesture = currentSmoothedGesture;
        if (gestureConfirmationCount >= GESTURE_CONFIRM_THRESHOLD) {
            gesture = rawGesture;
            currentSmoothedGesture = gesture;
        }

        // Debug: Show Gesture & State
        canvasCtx.fillStyle = "white";
        canvasCtx.font = "16px Arial";
        canvasCtx.fillText(`Gesture: ${gesture} (Raw: ${rawGesture})`, 10, 20);
        canvasCtx.fillText(`Active: ${activeCardIndex} | Hover: ${hoveredCardIndex} | Playing: ${playingVideoCardIndex}`, 10, 40);
        
        // 显示自动滚动状态
        const scrollStatus = isAutoScrollPausedByUser ? '⏸️暂停' : '▶️开启';
        canvasCtx.fillStyle = isAutoScrollPausedByUser ? "#FFD700" : "#00FF00";
        canvasCtx.fillText(`自动滚动: ${scrollStatus}`, 10, 140);
        
        // 显示大拇指和OK手势状态（用于调试）
        const thumbTip = landmarks[4];
        const indexMCP = landmarks[5];
        const middleMCP = landmarks[9];
        // indexTip 和 wrist 已在上面声明，不再重复声明
        const handSize = Math.hypot(middleMCP.x - wrist.x, middleMCP.y - wrist.y);
        const thumbIndexDist = Math.hypot(thumbTip.x - indexMCP.x, thumbTip.y - indexMCP.y);
        const thumbRatio = (thumbIndexDist / handSize).toFixed(2);
        
        // OK手势检测
        const okDist = Math.hypot(thumbTip.x - indexTip.x, thumbTip.y - indexTip.y);
        const okRatio = (okDist / handSize).toFixed(2);
        
        canvasCtx.fillText(`Thumb: ${thumbRatio} | OK: ${okRatio} (< 0.15)`, 10, 60);
        
        // 显示手势提示
        canvasCtx.fillStyle = "white";
        canvasCtx.fillText(`选中: 视频${selectedSlot > 0 ? selectedSlot : '-'}`, 10, 80);
        
        if (gesture === 'ONE') {
            canvasCtx.fillStyle = "#FF4444";
            canvasCtx.fillText(`☝️ 比1 选择视频1`, 10, 100);
        } else if (gesture === 'TWO') {
            canvasCtx.fillStyle = "#44FF44";
            canvasCtx.fillText(`✌️ 比2 选择视频2`, 10, 100);
        } else if (gesture === 'THREE') {
            canvasCtx.fillStyle = "#4444FF";
            canvasCtx.fillText(`🤟 比3 选择视频3`, 10, 100);
        } else if (gesture === 'OPEN') {
            canvasCtx.fillStyle = "#00FFFF";
            if (hoveredCardIndex !== -1 && playingVideoCardIndex === -1) {
                canvasCtx.fillText(`🖐️ 张开确认播放`, 10, 100);
            } else if (isPaused) {
                canvasCtx.fillText(`🖐️ 张开继续播放`, 10, 100);
            } else {
                canvasCtx.fillText(`🖐️ 张开手`, 10, 100);
            }
        } else if (gesture === 'FIST') {
            canvasCtx.fillStyle = "#FFD700";
            canvasCtx.fillText(`✊ 握拳暂停`, 10, 100);
        } else if (gesture === 'THUMB_UP') {
            canvasCtx.fillStyle = "#00FF00";
            if (playingVideoCardIndex !== -1) {
                canvasCtx.fillText(`👍 大拇指停止播放`, 10, 100);
            } else {
                canvasCtx.fillText(`👍 大拇指切换自动滚动`, 10, 100);
            }
        } else if (gesture === 'SHAKA') {
            canvasCtx.fillStyle = "#FF00FF";
            canvasCtx.fillText(`🤙 比6洗牌`, 10, 100);
        } else if (gesture === 'PINKY') {
            canvasCtx.fillStyle = "#FF00FF";
            canvasCtx.fillText(`🤙 比小拇指回收`, 10, 100);
        } else if (gesture === 'OK') {
            canvasCtx.fillStyle = "#FF00FF";
            canvasCtx.fillText(`👌 OK翻牌`, 10, 100);
        }
        
        // 显示当前播放状态
        if (playingVideoCardIndex !== -1) {
            canvasCtx.fillStyle = isPaused ? "#FFD700" : "#00FFFF";
            canvasCtx.font = "bold 18px Arial";
            const statusText = isPaused ? `⏸️ 暂停: 视频${selectedSlot}` : `▶️ 播放: 视频${selectedSlot}`;
            canvasCtx.fillText(statusText, 10, 120);
            canvasCtx.font = "16px Arial";
        }
        
        // --- 3. 新的手势交互逻辑（手指计数+张开确认）---
        
        // 🤙 比小拇指 - 回收卡牌
        if (gesture === 'PINKY' && lastGesture !== 'PINKY') {
            console.log('🤙 检测到比小拇指手势 - playingVideoCardIndex:', playingVideoCardIndex, 'hoveredCardIndex:', hoveredCardIndex, 'activeCardIndex:', activeCardIndex);
            
            // 优先回收正在播放的视频卡牌，其次是悬停或展示中的卡牌
            const cardToCollect = playingVideoCardIndex !== -1 ? playingVideoCardIndex : 
                                 (hoveredCardIndex !== -1 ? hoveredCardIndex : activeCardIndex);
            
            console.log('🤙 要回收的卡牌索引:', cardToCollect);
            
            if (cardToCollect !== -1) {
                const cards = document.querySelectorAll('.card');
                const targetCard = Array.from(cards).find(c => parseInt(c.dataset.index) === cardToCollect);
                
                console.log('🤙 找到目标卡牌:', targetCard ? '是' : '否');
                
                if (targetCard && !targetCard.isCollecting) {
                    // 关闭全屏视频
                    closeFullscreenVideo();
                    
                    collectCard(targetCard);
                    showStatus('🤙 回收卡牌', 1500);
                    console.log('✅ 回收卡牌完成:', cardToCollect);
                    
                    // 清除状态
                    activeCardIndex = -1;
                    hoveredCardIndex = -1;
                    selectedSlot = -1;
                    playingVideoCardIndex = -1;
                    isPaused = false;
                } else {
                    console.error('❌ 未找到目标卡牌或卡牌正在回收中');
                    showStatus('❌ 未找到卡牌', 1500);
                }
            } else {
                console.log('⚠️ 没有可回收的卡牌');
                showStatus('⚠️ 请先翻开或选中卡牌', 1500);
            }
        }
        
        // 🤙 比6 (SHAKA) - 洗牌
        else if (gesture === 'SHAKA' && lastGesture !== 'SHAKA') {
            shuffleCards();
            activeCardIndex = -1;
            hoveredCardIndex = -1;
            selectedSlot = -1;
            playingVideoCardIndex = -1;
            isPaused = false;
            isAutoScrollPausedByUser = false;
        }
        
        // ☝️ 比1 - 选择视频1
        else if (gesture === 'ONE') {
            if (lastGesture !== 'ONE') {
                const cardIndex = selectCardByMaterialNumber(1);
                console.log('☝️ 比1 - 选择视频1, 卡牌索引:', cardIndex);
                if (cardIndex !== -1) {
                    hoveredCardIndex = cardIndex;
                    selectedSlot = 1;
                    cursorElement.style.borderColor = "#FF4444";
                    showStatus('☝️ 已选中视频1（张开手确认播放）', 1500);
                } else {
                    showStatus('❌ 视频1不在场上', 1500);
                }
            }
            cursorElement.style.borderColor = "#FF4444";
            cursorElement.style.borderWidth = "3px";
        }
        
        // ✌️ 比2 - 选择视频2
        else if (gesture === 'TWO') {
            if (lastGesture !== 'TWO') {
                const cardIndex = selectCardByMaterialNumber(2);
                console.log('✌️ 比2 - 选择视频2, 卡牌索引:', cardIndex);
                if (cardIndex !== -1) {
                    hoveredCardIndex = cardIndex;
                    selectedSlot = 2;
                    cursorElement.style.borderColor = "#44FF44";
                    showStatus('✌️ 已选中视频2（张开手确认播放）', 1500);
                } else {
                    showStatus('❌ 视频2不在场上', 1500);
                }
            }
            cursorElement.style.borderColor = "#44FF44";
            cursorElement.style.borderWidth = "3px";
        }
        
        // 🤟 比3 - 选择视频3
        else if (gesture === 'THREE') {
            if (lastGesture !== 'THREE') {
                const cardIndex = selectCardByMaterialNumber(3);
                console.log('🤟 比3 - 选择视频3, 卡牌索引:', cardIndex);
                if (cardIndex !== -1) {
                    hoveredCardIndex = cardIndex;
                    selectedSlot = 3;
                    cursorElement.style.borderColor = "#4444FF";
                    showStatus('🤟 已选中视频3（张开手确认播放）', 1500);
                } else {
                    showStatus('❌ 视频3不在场上', 1500);
                }
            }
            cursorElement.style.borderColor = "#4444FF";
            cursorElement.style.borderWidth = "3px";
        }
        
        // 🖐️ 张开手 - 确认播放或继续播放或倾斜滚动
        else if (gesture === 'OPEN') {
            // 首先检查是否需要播放/继续播放
            if (lastGesture !== 'OPEN') {
                const timeSinceAction = Date.now() - lastActionTime;
                
                if (timeSinceAction > ACTION_DEBOUNCE) {
                    // 情况1: 如果已选中但未播放 -> 开始播放
                    if (hoveredCardIndex !== -1 && playingVideoCardIndex === -1) {
                        activeCardIndex = hoveredCardIndex;
                        playingVideoCardIndex = hoveredCardIndex;
                        isPaused = false;
                        flipCard(activeCardIndex);
                        
                        const cards = document.querySelectorAll('.card');
                        const targetCard = Array.from(cards).find(c => parseInt(c.dataset.index) === activeCardIndex);
                        const hasVideo = targetCard && targetCard.querySelector('video') !== null;
                        
                        if (hasVideo) {
                            showStatus(`🖐️ 播放视频${selectedSlot}`, 2000);
                            showSubtitle(selectedSlot);
                        }
                        console.log('✅ 开始播放:', activeCardIndex);
                    }
                    // 情况2: 如果正在暂停 -> 继续播放
                    else if (isPaused && playingVideoCardIndex !== -1) {
                        isPaused = false;
                        activeCardIndex = playingVideoCardIndex;
                        
                        // 重新打开全屏
                        const cards = document.querySelectorAll('.card');
                        const targetCard = Array.from(cards).find(c => parseInt(c.dataset.index) === activeCardIndex);
                        if (targetCard) {
                            targetCard.classList.add('flipped');
                            targetCard.classList.remove('paused'); // 移除暂停标记
                            const video = targetCard.querySelector('video');
                            if (video) {
                                showFullscreenVideo(video.src);
                            }
                        }
                        
                        showStatus(`▶️ 继续播放视频${selectedSlot}`, 1500);
                        showSubtitle(selectedSlot);
                        console.log('✅ 继续播放:', playingVideoCardIndex);
                    }
                    
                    lastActionTime = Date.now();
                }
            }
            
            // 🎯 倾斜滚动功能（不管是否在播放视频）
            const middleTip = landmarks[12];
            const tiltX = middleTip.x - wrist.x;
            
            const TILT_THRESHOLD = 0.08;
            const sensitivity = 15;
            
            if (Math.abs(tiltX) > TILT_THRESHOLD) {
                const magnitude = (Math.abs(tiltX) - TILT_THRESHOLD);
                const speed = magnitude * magnitude * sensitivity * MAX_SPEED * 2;
                
                if (tiltX < 0) {
                    targetScroll += speed; // 向左倾斜 -> 向左滚动
                } else {
                    targetScroll -= speed; // 向右倾斜 -> 向右滚动
                }
                
                cursorElement.style.borderColor = "#00FFFF"; // 青色表示滚动中
                cursorElement.style.borderWidth = "4px";
            } else {
                cursorElement.style.borderColor = "#00FFFF";
                cursorElement.style.borderWidth = "2px";
            }
        }
        
        // ✊ 握拳 - 暂停并缩小
        else if (gesture === 'FIST') {
            console.log(`🔍 [FIST检测] 握拳手势被识别! playingVideoCardIndex=${playingVideoCardIndex}, isPaused=${isPaused}, lastGesture=${lastGesture}`);
            if (lastGesture !== 'FIST') {
                const timeSinceAction = Date.now() - lastActionTime;
                
                console.log(`🔍 [FIST检测] 第一次识别FIST，timeSinceAction=${timeSinceAction}, ACTION_DEBOUNCE=${ACTION_DEBOUNCE}`);
                if (timeSinceAction > ACTION_DEBOUNCE) {
                    // 如果正在播放 -> 暂停但保持翻牌状态
                    console.log(`🔍 [FIST检测] 进入暂停逻辑检查: playingVideoCardIndex=${playingVideoCardIndex}, !isPaused=${!isPaused}`);
                    if (playingVideoCardIndex !== -1 && !isPaused) {
                        isPaused = true;
                        
                        // 关闭全屏
                        closeFullscreenVideo();
                        
                        // 🎯 设置activeCardIndex为playingVideoCardIndex，确保卡牌不会被清理
                        activeCardIndex = playingVideoCardIndex;
                        
                        // 🎯 保持卡牌翻开状态，只是缩小
                        const cards = document.querySelectorAll('.card');
                        cards.forEach(c => {
                            if (parseInt(c.dataset.index) === playingVideoCardIndex) {
                                // 确保flipped状态存在
                                const cardIndex = parseInt(c.dataset.index);
                                const hadFlipped = c.classList.contains('flipped');
                                c.classList.add('flipped');
                                c.classList.add('paused');
                                // 移除hovered
                                c.classList.remove('hovered');
                                
                                // 🔍 详细检查DOM和CSS
                                const cardInner = c.querySelector('.card-inner');
                                const computedTransform = cardInner ? window.getComputedStyle(cardInner).transform : 'N/A';
                                const allClasses = Array.from(c.classList).join(',');
                                
                                console.log(`🔍 [FIST暂停] 卡牌${cardIndex}状态: flipped=${c.classList.contains('flipped')}, paused=${c.classList.contains('paused')}, 之前有flipped=${hadFlipped}`);
                                console.log(`🔍 [FIST暂停] activeCardIndex=${activeCardIndex}, playingVideoCardIndex=${playingVideoCardIndex}, isPaused=${isPaused}`);
                                console.log(`🔍 [FIST暂停] DOM检查: card-inner存在=${!!cardInner}, computed transform=${computedTransform}, 所有类=${allClasses}`);
                                
                                // 如果transform不正确，强制触发
                                if (cardInner && !computedTransform.includes('matrix')) {
                                    console.warn(`⚠️ [FIST暂停] 卡牌${cardIndex}的transform可能未正确应用，尝试强制刷新...`);
                                    void c.offsetWidth; // 强制重排
                                }
                            }
                        });
                        
                        showStatus(`⏸️ 暂停视频${selectedSlot}（保持翻牌，张开手继续）`, 2000);
                        hideSubtitle(); // 暂停时隐藏字幕
                        console.log('⏸️ 暂停播放，保持翻牌状态, activeCardIndex:', activeCardIndex, 'playingVideoCardIndex:', playingVideoCardIndex);
                    }
                    
                    lastActionTime = Date.now();
                }
            }
            cursorElement.style.borderColor = "#FFD700";
            cursorElement.style.borderWidth = "3px";
        }
        
        // 👍 大拇指 - 停止播放或暂停/恢复自动滚动
        else if (gesture === 'THUMB_UP') {
            if (lastGesture !== 'THUMB_UP') {
                const timeSinceAction = Date.now() - lastActionTime;
                
                // 🎯 增加防抖时间，避免误触（特别是做OK手势时误识别）
                if (timeSinceAction > ACTION_DEBOUNCE) {
                    // 情况1: 如果正在播放视频 -> 停止播放
                    if (playingVideoCardIndex !== -1) {
                        const cards = document.querySelectorAll('.card');
                        cards.forEach(c => {
                            if (parseInt(c.dataset.index) === playingVideoCardIndex) {
                                c.classList.remove('flipped');
                                c.classList.remove('hovered');
                                const video = c.querySelector('video');
                                if (video) video.pause();
                                closeFullscreenVideo();
                            }
                        });
                        
                        activeCardIndex = -1;
                        hoveredCardIndex = -1;
                        selectedSlot = -1;
                        playingVideoCardIndex = -1;
                        isPaused = false;
                        hideSubtitle();
                        
                        showStatus('👍 停止播放', 1500);
                        console.log('✅ 停止播放，状态已重置');
                    }
                    // 情况2: 如果没有播放视频 -> 切换自动滚动状态
                    else {
                        // 🎯 额外检查：距离上次切换滚动至少1秒，避免频繁误触
                        const timeSinceScrollToggle = Date.now() - lastScrollToggleTime;
                        if (timeSinceScrollToggle > SCROLL_TOGGLE_DEBOUNCE) {
                            isAutoScrollPausedByUser = !isAutoScrollPausedByUser;
                            lastScrollToggleTime = Date.now();
                            
                            if (isAutoScrollPausedByUser) {
                                showStatus('👍 暂停自动滚动', 1500);
                                console.log('⏸️ 暂停自动滚动');
                            } else {
                                showStatus('👍 恢复自动滚动', 1500);
                                console.log('▶️ 恢复自动滚动');
                            }
                        }
                    }
                    
                    lastActionTime = Date.now();
                }
            }
            cursorElement.style.borderColor = "#00FF00";
            cursorElement.style.borderWidth = "2px";
        }
        
        // 👌 OK手势 - 翻牌/收牌
        else if (gesture === 'OK') {
            if (lastGesture !== 'OK') {
                const timeSinceAction = Date.now() - lastActionTime;
                
                if (timeSinceAction > ACTION_DEBOUNCE) {
                    // 检查是否有悬停的卡牌（非视频播放状态）
                    if (hoveredCardIndex !== -1 && playingVideoCardIndex === -1 && selectedSlot === -1) {
                        const cards = document.querySelectorAll('.card');
                        const targetCard = Array.from(cards).find(c => parseInt(c.dataset.index) === hoveredCardIndex);
                        
                        if (targetCard) {
                            // 🎯 如果卡牌是暂停状态，不允许OK手势操作
                            if (targetCard.classList.contains('paused')) {
                                showStatus('⚠️ 暂停中的卡牌无法操作', 1500);
                                return;
                            }
                            
                            const hasVideo = targetCard.querySelector('video') !== null;
                            
                            // 切换翻牌状态
                            if (targetCard.classList.contains('flipped')) {
                                // 收回卡牌
                                targetCard.classList.remove('flipped');
                                targetCard.classList.remove('hovered');
                                activeCardIndex = -1;
                                showStatus('👌 收回卡牌', 1000);
                                console.log('👌 收回卡牌:', hoveredCardIndex);
                            } else {
                                // 翻开卡牌
                                targetCard.classList.add('flipped');
                                activeCardIndex = hoveredCardIndex;
                                
                                // 如果是视频卡牌，不自动全屏（让用户自己选择是否播放）
                                if (hasVideo) {
                                    showStatus('👌 翻开卡牌（比1/2/3+张开手播放）', 2000);
                                } else {
                                    showStatus('👌 翻开卡牌', 1000);
                                }
                                console.log('👌 翻开卡牌:', hoveredCardIndex);
                            }
                        }
                    } else if (playingVideoCardIndex !== -1) {
                        showStatus('⚠️ 请先停止播放视频', 1500);
                    } else if (hoveredCardIndex === -1) {
                        showStatus('⚠️ 请将手掌移到卡牌上方', 1500);
                    }
                    
                    lastActionTime = Date.now();
                }
            }
            cursorElement.style.borderColor = "#FF00FF";
            cursorElement.style.borderWidth = "3px";
        }
        
        // 其他手势 - 重置光标样式
        else {
            cursorElement.style.borderColor = "rgba(255,255,255,0.5)";
            cursorElement.style.borderWidth = "2px";
        }
        
        lastGesture = gesture;
        
    } else {
        // No Hands Detected
        hoveredCardIndex = -1;
        cursorElement.style.opacity = '0';
    }
    
    canvasCtx.restore();
}

// ✅ 新手势系统已完成

// ---------------- Mouse / Fallback Interaction ----------------
// 简化的鼠标控制（如果没有手势识别时使用）
function initMouseControl() {
    window.addEventListener('mousemove', (e) => {
        if (typeof Hands !== 'undefined' && window.handsInstance) return;

        cursorX = e.clientX;
        cursorY = e.clientY;
        
        cursorElement.style.transform = `translate(${cursorX}px, ${cursorY}px)`;
        cursorElement.style.opacity = '1';
        
        // 🎯 更新区域指示器高亮（鼠标模式）
        const screenWidth = window.innerWidth;
        if (zoneLeft && zoneMiddle && zoneRight) {
            zoneLeft.classList.remove('active');
            zoneMiddle.classList.remove('active');
            zoneRight.classList.remove('active');
            
            if (cursorX < screenWidth * 0.33) {
                zoneLeft.classList.add('active');
            } else if (cursorX < screenWidth * 0.67) {
                zoneMiddle.classList.add('active');
            } else {
                zoneRight.classList.add('active');
            }
        }
    });

    // 鼠标点击 - 循环选择视频并播放
    let mouseClickCount = 0;
    window.addEventListener('click', (e) => {
        if (typeof Hands !== 'undefined' && window.handsInstance) return;
        
        // 如果没有正在播放，点击选择视频（循环1->2->3->1）
        if (playingVideoCardIndex === -1) {
            mouseClickCount = (mouseClickCount % 3) + 1;
            const targetMaterialNumber = mouseClickCount;
            
            const cardIndex = selectCardByMaterialNumber(targetMaterialNumber);
            if (cardIndex !== -1) {
                hoveredCardIndex = cardIndex;
                selectedSlot = targetMaterialNumber;
                activeCardIndex = cardIndex;
                playingVideoCardIndex = activeCardIndex;
                isPaused = false;
                flipCard(activeCardIndex);
                
                showStatus(`📹 播放视频${targetMaterialNumber}`, 2000);
                showSubtitle(targetMaterialNumber);
            }
        } else {
            // 如果已有播放，点击停止播放
            const cards = document.querySelectorAll('.card');
            cards.forEach(c => {
                if (parseInt(c.dataset.index) === playingVideoCardIndex) {
                    c.classList.remove('flipped');
                    const video = c.querySelector('video');
                    if (video) video.pause();
                    closeFullscreenVideo();
                }
            });
            activeCardIndex = -1;
            hoveredCardIndex = -1;
            playingVideoCardIndex = -1;
            selectedSlot = -1;
            isPaused = false;
            hideSubtitle();
            
            showStatus('👍 停止播放', 1500);
        }
    });
}

// ---------------- Camera ----------------
async function startCamera() {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        console.warn("Browser API navigator.mediaDevices.getUserMedia not available");
        statusMessage.innerText = "Camera API Not Available";
        return;
    }
    try {
        const stream = await navigator.mediaDevices.getUserMedia({ video: true });
        videoElement.srcObject = stream;
        videoElement.onloadedmetadata = () => {
            // Initialize Debug Canvas Resolution
            canvasElement.width = 320;
            canvasElement.height = 240;

            videoElement.play();
            statusMessage.innerText = "手势识别已启动 ✋\n👌 OK翻牌 | 🤙 小拇指回收 | 比1/2/3选视频 → 张开手播放\n握拳暂停保持翻牌 | 大拇指切换滚动 | 比6洗牌";
            statusMessage.style.opacity = 1;
            setTimeout(() => { statusMessage.style.opacity = 0; }, 7000);
            
            const cameraLoop = async () => {
                if (window.handsInstance) {
                    await window.handsInstance.send({image: videoElement});
                }
                requestAnimationFrame(cameraLoop);
            };
            cameraLoop();
        };
    } catch (e) {
        console.error("Camera failed to start:", e);
        window.handsInstance = null;
        
        if (e.name === 'NotFoundError' || e.name === 'DevicesNotFoundError') {
            statusMessage.innerText = "No Camera Found. Mouse Mode Active.";
        } else if (e.name === 'NotAllowedError' || e.name === 'PermissionDeniedError') {
            statusMessage.innerText = "Camera Denied. Mouse Mode Active.";
        } else {
            statusMessage.innerText = "Camera Error. Mouse Mode Active.";
        }
        setTimeout(() => { statusMessage.style.opacity = 0; }, 3000);
    }
}

// 删除下面的旧代码块
/*
                         // Clear viewing mode if active
                         viewingCardIndex = -1;
                         activeCardIndex = -1;
                         hoveredCardIndex = -1;
                     }
                     pinchState = false;
                     cursorElement.classList.remove('active');
                 }
            }
            // Check for OPEN -> ENTER VIEWING MODE
            else if (gesture === 'OPEN') {
                // statusMessage.innerText = "查看模式 (再次握拳+剪刀手收集)";
                
                // If we are NOT already in viewing mode, entering it releases the pinch
                if (viewingCardIndex === -1) {
                    if (activeCardIndex !== -1) {
                        const cards = document.querySelectorAll('.card');
                        cards.forEach(c => { 
                            if (parseInt(c.dataset.index) === activeCardIndex) {
                                c.classList.add('viewing');
                            }
                        });
                        viewingCardIndex = activeCardIndex; // Set viewing mode
                        activeCardIndex = -1; // Clear active (no longer grabbing)
                    }
                    pinchState = false;
                    cursorElement.classList.remove('active');
                } else {
                    // If we ARE already in viewing mode (and pinched), assume the user is trying to transition
                    // from FIST to SCISSORS and might accidentally trigger OPEN.
                    // We DO NOT release pinchState here. We just update message.
                    // statusMessage.innerText = "准备收集... (请伸出剪刀手)";
                }
            }
            // Otherwise, keep HOLDING (Fist, Point, or transitioning)
            else {
                // statusMessage.innerText = "Holding... (Scissors to Collect)";
                cursorElement.classList.add('active');
                cursorElement.style.borderColor = "#FFD700"; // Gold
            }
        } 
        // STATE: HOVERING / IDLE
        else {
            // Check for FIST -> GRAB or EXIT viewing
            if (gesture === 'FIST') {
                // If in viewing mode, EXIT viewing mode (return to carousel, keep flipped)
                if (viewingCardIndex !== -1) {
                    const exitedCardIndex = viewingCardIndex; // 记住退出的卡牌
                    const cards = document.querySelectorAll('.card');
                    cards.forEach(c => { 
                        if (parseInt(c.dataset.index) === viewingCardIndex) {
                            // 保持翻开状态，移除 viewing 模式，添加 paused 状态
                            c.classList.remove('viewing');
                            c.classList.remove('hovered');
                            c.classList.add('paused');
                            
                            // 立即重置 visual 状态到正常大小
                            if (c.visual) {
                                c.visual.scale = 1.0;
                                c.visual.y = 0;
                            }
                            
                            // 暂停视频
                            const video = c.querySelector('video');
                            if (video) {
                                video.pause();
                            }
                            closeFullscreenVideo(); // 关闭全屏视频
                        }
                    });
                    viewingCardIndex = -1;
                    lastPausedTime = Date.now(); // 🎯 记录进入paused的时间
                    hoveredCardIndex = -1; // 🎯 清除悬停状态，要求用户松开拳头重新指向
                    
                    showStatus("停止播放（卡牌保持翻开）👊", 1500);
                }
                // Check if hovering a paused card, re-grab it
                else if (hoveredCardIndex !== -1) {
                    // 🎯 防抖：刚暂停的卡牌需要等待一段时间才能重新抓取
                    const timeSincePaused = Date.now() - lastPausedTime;
                    if (timeSincePaused >= PAUSED_DEBOUNCE) {
                        // 防抖时间已过，可以重新抓取
                        const cards = document.querySelectorAll('.card');
                        let targetCard = null;
                        cards.forEach(c => { 
                            if (parseInt(c.dataset.index) === hoveredCardIndex) {
                                targetCard = c;
                            }
                        });
                        
                        // If it's a paused card, remove paused state and grab it
                        if (targetCard && targetCard.classList.contains('paused')) {
                            targetCard.classList.remove('paused');
                        }
                        
                        pinchState = true;
                        activeCardIndex = hoveredCardIndex; 
                        flipCard(activeCardIndex);
                        
                        cursorElement.classList.add('active');
                        // statusMessage.innerText = "抓取中!";
                    }
                    // 如果还在防抖时间内，什么都不做（握拳但不抓取）
                } else {
                    // statusMessage.innerText = "握拳 (无目标)";
                }
            } 
            else if (gesture === 'POINT' || gesture === 'OPEN' || gesture === 'SCISSORS') {
                // Normal Movement
                cursorElement.classList.remove('active');
                
                // --- 1. SELECTION LOGIC (POINT Only) ---
                if (gesture === 'POINT') {
                    // statusMessage.innerText = "Point to Select";
                    cursorElement.style.borderColor = "white";
                    isIndexPointing = true; // Enable hover effects
                } else {
                    // OPEN or SCISSORS -> No Selection
                    isIndexPointing = false; // DISABLE hover
                    cursorElement.style.borderColor = "rgba(255,255,255,0.3)";
                }

                // --- 2. SCROLL LOGIC (Gesture Specific) ---
                
                // Calculate Tilt (Orientation)
                // Use different sensitivity for Point vs Open
                let tiltX = 0;
                let sensitivity = 0;
                
                if (gesture === 'OPEN') {
                    // OPEN Hand: Use Wrist to Middle Finger TIP for maximum leverage
                    // This allows controlling direction by rotating wrist without moving arm to edge
                    const middleTip = landmarks[12];
                    tiltX = middleTip.x - wrist.x; 
                    sensitivity = 15; // Higher sensitivity for Open Hand navigation
                    
                    // statusMessage.innerText = "Tilt Hand to Scroll ↔️";
                } else {
                    // POINT/Others: Use Wrist to Middle Knuckle (Base) for subtle control
                    const middleBase = landmarks[9];
                    tiltX = middleBase.x - wrist.x;
                    sensitivity = 8;
                }

                // Apply Deadzone
                const TILT_THRESHOLD = 0.05; 
                
                // Block scrolling if Pointing AND hovering a card (Selection Mode) OR in viewing mode
                const isSelecting = (gesture === 'POINT' && hoveredCardIndex !== -1);
                const isViewing = (viewingCardIndex !== -1);
                
                if (!isSelecting && !isViewing && Math.abs(tiltX) > TILT_THRESHOLD) {
                    // Non-linear speed curve (quadratic) for better control
                    const magnitude = (Math.abs(tiltX) - TILT_THRESHOLD);
                    const speed = magnitude * magnitude * sensitivity * MAX_SPEED * 2; // Squared response
                    
                    if (tiltX < 0) {
                        targetScroll += speed; // Tilt Left -> Move Content Right (Go Left)
                    } else {
                        targetScroll -= speed; // Tilt Right -> Move Content Left (Go Right)
                    }
                    
                    // Visual Feedback for Scrolling
                    if (Math.abs(speed) > 1) {
                        cursorElement.style.borderColor = "#00FFFF"; // Cyan when scrolling active
                        cursorElement.style.borderWidth = "4px";
                    } else {
                        cursorElement.style.borderWidth = "2px";
                    }
                } else {
                     cursorElement.style.borderWidth = "2px";
                }
            }
        }
        
    } else {
        // No Hands
        isIndexPointing = false;
        hoveredCardIndex = -1;
        
        if (pinchState) {
             pinchState = false; 
             // If we were holding a card and lost hand tracking, default to VIEWING MODE instead of closing it.
             // This prevents accidental closing when hand goes out of frame or recognition fails.
             if (activeCardIndex !== -1) {
                 const cards = document.querySelectorAll('.card');
                 cards.forEach(c => { 
                     if (parseInt(c.dataset.index) === activeCardIndex) {
                         c.classList.add('viewing');
                     }
                 });
                 viewingCardIndex = activeCardIndex;
                 activeCardIndex = -1;
                 // statusMessage.innerText = "手势丢失 - 进入查看模式";
             }
        }
        // Note: Keep viewingCardIndex even when no hands detected (card stays enlarged)
        cursorElement.style.opacity = '0';
        cursorElement.classList.remove('active');
        // Only clear status if not showing the "Lost Hand" message we just set
        // if (!statusMessage.innerText.includes("手势丢失")) {
            // statusMessage.innerText = "";
        // }
    }
    
    canvasCtx.restore();
}

// ---------------- Mouse / Fallback Interaction ----------------
function initMouseControl() {
    window.addEventListener('mousemove', (e) => {
        if (typeof Hands !== 'undefined' && window.handsInstance) return; // Ignore if AI is working

        cursorX = e.clientX;
        cursorY = e.clientY;
        
        // Update visual cursor
        cursorElement.style.transform = `translate(${cursorX}px, ${cursorY}px)`;
        cursorElement.style.opacity = '1';

        // Scroll Logic (Edge of screen)
        const edgeThreshold = 100;
        if (cursorX < edgeThreshold) {
            targetScroll -= MAX_SPEED * 0.5;
        } else if (cursorX > window.innerWidth - edgeThreshold) {
            targetScroll += MAX_SPEED * 0.5;
        }
        
        // Hover Logic
        isIndexPointing = true; // Always "pointing" with mouse
        
        if (isFistPinching) {
             // statusMessage.innerText = "Drag Down to Collect";
        }
    });

    window.addEventListener('mousedown', (e) => {
        if (typeof Hands !== 'undefined' && window.handsInstance) return;
        
        isFistPinching = true;
        cursorElement.classList.add('active');
        
        if (hoveredCardIndex !== -1) {
            flipCard(hoveredCardIndex);
            // statusMessage.innerText = "Drag Down to Collect";
        }
    });

    window.addEventListener('mouseup', (e) => {
        if (typeof Hands !== 'undefined' && window.handsInstance) return;

        isFistPinching = false;
        cursorElement.classList.remove('active');

        if (activeCardIndex !== -1) {
             const cards = document.querySelectorAll('.card');
             let targetCard = null;
             cards.forEach(c => {
                 if (parseInt(c.dataset.index) === activeCardIndex) targetCard = c;
             });
             
             if (targetCard) {
                 // Mouse Logic: Check Position for drag-to-collect (Bottom 25%)
                 if (e.clientY > window.innerHeight * 0.75) {
                     collectCard(targetCard);
                     activeCardIndex = -1;
                     hoveredCardIndex = -1; 
                     // statusMessage.innerText = "Collected!";
                 } else {
                     targetCard.classList.add('viewing');
                     // statusMessage.innerText = "Viewing Mode";
                     activeCardIndex = -1;
                 }
             }
        }
    });
}

// ---------------- Camera ----------------
async function startCamera() {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        console.warn("Browser API navigator.mediaDevices.getUserMedia not available");
        statusMessage.innerText = "Camera API Not Available";
        return;
    }
    try {
        const stream = await navigator.mediaDevices.getUserMedia({ video: true });
        videoElement.srcObject = stream;
        videoElement.onloadedmetadata = () => {
            // Initialize Debug Canvas Resolution
            canvasElement.width = 320;
            canvasElement.height = 240;

            videoElement.play();
            statusMessage.innerText = "Auto Scroll ON ⏩";
            statusMessage.style.opacity = 1;
            setTimeout(() => { statusMessage.style.opacity = 0; }, 2000);
            
            const cameraLoop = async () => {
                if (window.handsInstance) {
                    await window.handsInstance.send({image: videoElement});
                }
                requestAnimationFrame(cameraLoop);
            };
            cameraLoop();
        };
    } catch (e) {
        console.error("Camera failed to start:", e);
        // Fallback to mouse mode on error
        window.handsInstance = null;
        
        if (e.name === 'NotFoundError' || e.name === 'DevicesNotFoundError') {
            statusMessage.innerText = "No Camera Found. Mouse Mode Active.";
        } else if (e.name === 'NotAllowedError' || e.name === 'PermissionDeniedError') {
            statusMessage.innerText = "Camera Denied. Mouse Mode Active.";
        } else {
            statusMessage.innerText = "Camera Error. Mouse Mode Active.";
        }
        setTimeout(() => { statusMessage.style.opacity = 0; }, 3000);
    }
}
*/
// 旧代码块结束

// ---------------- Initialization & Safety ----------------

async function initApp() {
    statusMessage.innerText = "Loading Configuration...";
    statusMessage.style.opacity = 1;
    
    await loadConfig();
    applyConfig();
    
    // Init Visuals
    // Particles might already be running, but we ensure cards are set
    initCards();
    updateCarousel();
    initMouseControl();

    // Init Camera/AI
    if (typeof Hands === 'undefined') {
        console.warn("MediaPipe Hands library not found. Falling back to Mouse Mode.");
        statusMessage.innerText = "AI Failed to Load. Mouse Mode Active.";
        setTimeout(() => { statusMessage.style.opacity = 0; }, 3000);
    } else {
        // Attempt to load AI
        const hands = new Hands({locateFile: (file) => {
            return `https://cdn.jsdelivr.net/npm/@mediapipe/hands/${file}`;
        }});

        hands.setOptions({
            maxNumHands: 1,
            modelComplexity: 1,
            minDetectionConfidence: 0.5,
            minTrackingConfidence: 0.5
        });

        hands.onResults(onResults);
        window.handsInstance = hands;
        
        startCamera();
    }
}

initApp();
