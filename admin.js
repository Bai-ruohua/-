const TAROT_NAMES = [
    "愚者 (The Fool)", "魔术师 (The Magician)", "女祭司 (The High Priestess)", "皇后 (The Empress)", 
    "皇帝 (The Emperor)", "教皇 (The Hierophant)", "恋人 (The Lovers)", "战车 (The Chariot)", 
    "力量 (Strength)", "隐士 (The Hermit)"
];

    // State
let config = {
    scrollSpeed: 60,
    showDebugCamera: true, // Default to true
    backgroundImage: null, // New Global Background
    cardBackImage: null, // Shared Card Back Cover
    cards: {} // index -> { image: base64 }
};

// DOM
const scrollSpeedInput = document.getElementById('scrollSpeed');
const speedValueDisplay = document.getElementById('speedValue');
const debugCameraToggle = document.getElementById('debugCameraToggle'); // New toggle

const bgPreview = document.getElementById('bgPreview');
const bgUpload = document.getElementById('bgUpload');
const removeBgBtn = document.getElementById('removeBgBtn');

const cardBackPreview = document.getElementById('cardBackPreview');
const cardBackUpload = document.getElementById('cardBackUpload');
const removeCardBackBtn = document.getElementById('removeCardBackBtn');

const cardsList = document.getElementById('cardsList');
const saveBtn = document.getElementById('saveBtn');
const resetBtn = document.getElementById('resetBtn');

// Init
async function init() {
    // 添加动画样式
    const style = document.createElement('style');
    style.innerHTML = `
        @keyframes pulse {
            0%, 100% {
                transform: scale(1);
                box-shadow: 0 0 0 0 rgba(255, 215, 0, 0.7);
            }
            50% {
                transform: scale(1.05);
                box-shadow: 0 0 20px 10px rgba(255, 215, 0, 0);
            }
        }
    `;
    document.head.appendChild(style);
    
    await loadConfig();
    render();
    setupListeners();
}

async function loadConfig() {
    // Try IndexedDB first (Primary storage for large files)
    try {
        const dbStored = await loadConfigFromDB();
        if (dbStored) {
            config = { ...config, ...dbStored };
            console.log("Loaded config from IndexedDB");
            
            // 检查是否有本地文件标记，提示用户
            let missingLocalFiles = [];
            Object.keys(config.cards || {}).forEach(index => {
                if (config.cards[index]?.fileInfo?.isLocalFile) {
                    missingLocalFiles.push({
                        index: index,
                        name: config.cards[index].fileInfo.name
                    });
                }
            });
            
            if (missingLocalFiles.length > 0) {
                console.warn(`⚠️ 检测到 ${missingLocalFiles.length} 个本地文件需要重新选择`);
                setTimeout(() => {
                    const fileList = missingLocalFiles.map(f => `• ${f.index}. ${f.name}`).join('\n');
                    alert(`⚠️ 需要重新选择本地文件\n\n以下卡牌使用了本地文件引用，\n刷新页面后需要重新选择：\n\n${fileList}\n\n提示：选择文件后会立即生效，无需保存。`);
                }, 1000);
            }
            
            return;
        }
    } catch (e) {
        console.warn("IndexedDB load failed", e);
    }

    // Fallback to LocalStorage (Migration path)
    const stored = localStorage.getItem('kapai_config');
    if (stored) {
        try {
            const parsed = JSON.parse(stored);
            config = { ...config, ...parsed };
            console.log("Loaded config from LocalStorage (Legacy)");
        } catch (e) {
            console.error("Failed to parse config", e);
        }
    }
}

function render() {
    // Settings
    scrollSpeedInput.value = config.scrollSpeed;
    speedValueDisplay.innerText = config.scrollSpeed;
    debugCameraToggle.checked = config.showDebugCamera !== false; // Default true if undefined

    // Background Preview
    if (config.backgroundImage) {
        bgPreview.innerHTML = `<div style="width: 200px; height: 120px; background: url('${config.backgroundImage}') center/cover no-repeat; border: 2px solid #555; border-radius: 6px;"></div>`;
        removeBgBtn.style.display = 'inline-block';
    } else {
        bgPreview.innerHTML = `<div style="width: 200px; height: 120px; background: #333; border: 2px dashed #555; border-radius: 6px; display: flex; align-items: center; justify-content: center; color: #777;">无图片</div>`;
        removeBgBtn.style.display = 'none';
        bgUpload.value = ''; // Reset file input if cleared
    }

    // Card Back Cover Preview
    if (config.cardBackImage) {
        cardBackPreview.innerHTML = `<div style="width: 80px; height: 120px; background: url('${config.cardBackImage}') center/cover no-repeat; border: 2px solid #555; border-radius: 6px;"></div>`;
        removeCardBackBtn.style.display = 'inline-block';
    } else {
        cardBackPreview.innerHTML = `<div style="width: 80px; height: 120px; background: #333; border: 2px dashed #555; border-radius: 6px; display: flex; align-items: center; justify-content: center; color: #777;">无图片</div>`;
        removeCardBackBtn.style.display = 'none';
        cardBackUpload.value = '';
    }

    // Cards
    cardsList.innerHTML = '';
    TAROT_NAMES.forEach(async (name, index) => {
        const item = document.createElement('div');
        item.className = 'card-item';
        
        const cardData = config.cards[index];
        const hasImage = cardData && (cardData.image || cardData.fileKey);
        
        let previewContent = `<span style="font-size:20px; color:#555">?</span>`;
        let fileInfoText = '';
        
        if (cardData && cardData.fileKey) {
            // 从IndexedDB加载Blob文件
            try {
                const fileData = await loadFileFromDB(cardData.fileKey);
                if (fileData) {
                    const isVideo = fileData.type.startsWith('video/');
                    if (isVideo) {
                        previewContent = `<video src="${fileData.url}" muted loop autoplay style="width:100%; height:100%; object-fit:contain;"></video>`;
                    } else {
                        previewContent = `<img src="${fileData.url}">`;
                    }
                    const sizeMB = (fileData.size / 1024 / 1024).toFixed(2);
                    fileInfoText = `<small style="color:#a78bfa;">💾 Blob: ${fileData.name} (${sizeMB}MB)</small>`;
                }
            } catch (e) {
                console.error(`加载文件失败: ${cardData.fileKey}`, e);
                fileInfoText = `<small style="color:#f87171;">❌ 加载失败</small>`;
            }
        } else if (cardData && cardData.image) {
            // 使用存储的Base64或临时URL
            const previewSrc = cardData.image;
            if (previewSrc.startsWith('data:video') || previewSrc.startsWith('blob:')) {
                previewContent = `<video src="${previewSrc}" muted loop autoplay style="width:100%; height:100%; object-fit:contain;"></video>`;
            } else if (previewSrc.startsWith('data:image') || previewSrc.startsWith('blob:')) {
                previewContent = `<img src="${previewSrc}">`;
            } else {
                previewContent = `<img src="${previewSrc}">`;
            }
            fileInfoText = `<small style="color:#60a5fa;">💾 已存储</small>`;
        }

        item.innerHTML = `
            <div class="card-preview" id="preview-${index}">
                ${previewContent}
            </div>
            <div class="card-info">
                <h3>${index}. ${name}</h3>
                ${fileInfoText}
                <div class="file-input-wrapper">
                    <input type="file" accept="image/*,video/*" onchange="handleFileUpload(event, ${index})">
                </div>
                ${hasImage ? `<button class="btn-danger" style="margin:5px 0 0 0; padding:2px 8px; font-size:12px" onclick="removeImage(${index})">移除</button>` : ''}
            </div>
        `;
        cardsList.appendChild(item);
    });
}

function setupListeners() {
    scrollSpeedInput.addEventListener('input', (e) => {
        config.scrollSpeed = parseInt(e.target.value);
        speedValueDisplay.innerText = config.scrollSpeed;
    });

    debugCameraToggle.addEventListener('change', (e) => {
        config.showDebugCamera = e.target.checked;
    });

    // Background Image Handlers
    bgUpload.addEventListener('change', (e) => {
        const file = e.target.files[0];
        if (!file) return;

        const maxSize = 1 * 1024 * 1024 * 1024; // 1GB
        const fileSizeMB = file.size / 1024 / 1024;
        
        if (file.size > maxSize) {
            alert(`文件过大! 背景图片最大支持 1GB\n当前文件: ${fileSizeMB.toFixed(2)}MB`);
            e.target.value = '';
            return;
        }

        if (fileSizeMB > 100) {
            if (!confirm(`文件较大 (${fileSizeMB.toFixed(2)}MB)，是否继续？`)) {
                e.target.value = '';
                return;
            }
        }

        const reader = new FileReader();
        reader.onload = function(evt) {
            config.backgroundImage = evt.target.result;
            render();
        };
        reader.readAsDataURL(file);
    });

    removeBgBtn.addEventListener('click', () => {
        config.backgroundImage = null;
        render();
    });

    // Card Back Cover Handlers
    cardBackUpload.addEventListener('change', (e) => {
        const file = e.target.files[0];
        if (!file) return;

        const maxSize = 500 * 1024 * 1024; // 500MB
        const fileSizeMB = file.size / 1024 / 1024;
        
        if (file.size > maxSize) {
            alert(`文件过大! 卡牌背面图片最大支持 500MB\n当前文件: ${fileSizeMB.toFixed(2)}MB`);
            e.target.value = '';
            return;
        }

        if (fileSizeMB > 50) {
            if (!confirm(`文件较大 (${fileSizeMB.toFixed(2)}MB)，是否继续？`)) {
                e.target.value = '';
                return;
            }
        }

        const reader = new FileReader();
        reader.onload = function(evt) {
            config.cardBackImage = evt.target.result;
            render();
        };
        reader.readAsDataURL(file);
    });

    removeCardBackBtn.addEventListener('click', () => {
        config.cardBackImage = null;
        render();
    });

    saveBtn.addEventListener('click', async () => {
        saveBtn.innerText = "保存中...";
        saveBtn.disabled = true;
        
        try {
            // 计算总数据大小
            let totalSize = 0;
            if (config.backgroundImage) totalSize += config.backgroundImage.length;
            if (config.cardBackImage) totalSize += config.cardBackImage.length;
            Object.values(config.cards).forEach(card => {
                if (card.image) totalSize += card.image.length;
            });
            
            const totalMB = (totalSize / 1024 / 1024).toFixed(2);
            console.log(`正在保存配置... 总大小: ${totalMB}MB`);
            
            if (totalSize > 100 * 1024 * 1024) { // 超过100MB
                saveBtn.innerText = `保存中... (${totalMB}MB)`;
            }
            
        await saveConfig();
        saveBtn.innerText = "保存更改";
        saveBtn.disabled = false;
            alert(`✅ 设置已保存!\n总数据大小: ${totalMB}MB`);
        } catch (error) {
            saveBtn.innerText = "保存更改";
            saveBtn.disabled = false;
            alert(`❌ 保存失败!\n\n错误信息: ${error}\n\n可能原因：\n• 存储空间不足\n• 数据过大\n• 浏览器限制\n\n建议：\n• 清理浏览器缓存\n• 减小文件大小\n• 使用Chrome浏览器`);
            console.error('保存失败:', error);
        }
    });

    resetBtn.addEventListener('click', async () => {
        if(confirm('确定要重置所有设置并清空图片吗？')) {
            localStorage.removeItem('kapai_config');
            try {
                await clearConfigDB();
            } catch(e) { console.error(e); }
            location.reload();
        }
    });
}

window.handleFileUpload = async function(event, index) {
    const file = event.target.files[0];
    if (!file) return;

    const fileSizeMB = file.size / 1024 / 1024;
    const fileSizeGB = file.size / 1024 / 1024 / 1024;
    const sizeText = fileSizeMB > 1024 ? `${fileSizeGB.toFixed(2)}GB` : `${fileSizeMB.toFixed(2)}MB`;

    console.log(`📁 选择文件: ${file.name} (${sizeText})`);
    
    try {
        // 保存文件到IndexedDB（作为Blob，不是Base64！）
        const fileKey = `card_${index}`;
        await saveFileToDB(fileKey, file);
        
        // 创建预览URL
        const blobUrl = URL.createObjectURL(file);
        
        // 保存文件信息到配置
        if (!config.cards[index]) config.cards[index] = {};
        config.cards[index].fileKey = fileKey; // 存储文件key
        config.cards[index].fileInfo = {
            name: file.name,
            size: file.size,
            type: file.type,
            isBlobFile: true // 标记为Blob文件
        };
        config.cards[index].image = blobUrl; // 临时预览URL
        
        render(); // Re-render to show preview
        
        alert(`✅ 文件已保存成功！\n\n` +
              `文件名: ${file.name}\n` +
              `大小: ${sizeText}\n` +
              `存储方式: IndexedDB Blob\n\n` +
              `💡 优势：\n` +
              `• ✅ 支持大文件（你的800MB视频没问题！）\n` +
              `• ✅ 刷新后自动加载\n` +
              `• ✅ 不会内存溢出\n` +
              `• ✅ 直接存储文件，不转Base64\n\n` +
              `⏭️ 下一步：点击"保存更改"保存配置`);
              
    } catch (error) {
        console.error('文件保存失败:', error);
        alert(`❌ 文件保存失败！\n\n错误: ${error}\n\n可能原因：\n• 存储空间不足\n• 文件损坏\n• 浏览器不支持`);
        event.target.value = '';
    }
};

window.removeImage = async function(index) {
    // 移除IndexedDB中的文件
    const cardData = config.cards[index];
    if (cardData && cardData.fileKey) {
        try {
            await deleteFileFromDB(cardData.fileKey);
        } catch (e) {
            console.error('删除文件失败:', e);
        }
    }
    
    // 移除配置中的数据
    if (config.cards[index]) {
        delete config.cards[index].image;
        delete config.cards[index].fileInfo;
        delete config.cards[index].fileKey;
    }
    
    render();
};

async function saveConfig() {
    try {
        console.log('开始保存配置到IndexedDB...');
        
        // 计算配置大小
        const configStr = JSON.stringify(config);
        const configSizeMB = (configStr.length / 1024 / 1024).toFixed(2);
        console.log(`配置大小: ${configSizeMB}MB`);
        
        // 检查是否超过建议大小
        if (configStr.length > 500 * 1024 * 1024) { // 500MB
            console.warn('⚠️ 配置数据较大，保存可能需要较长时间...');
        }
        
        await saveConfigToDB(config);
        console.log('✅ 配置保存成功!');
        
        // 清除LocalStorage以节省空间
        localStorage.removeItem('kapai_config');
        
    } catch (e) {
        console.error('❌ 保存失败:', e);
        throw e; // 重新抛出让调用者处理
    }
}

init();

