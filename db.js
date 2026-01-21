const DB_NAME = 'KapaiDB';
const DB_VERSION = 2; // 升级版本以支持新的存储结构
const STORE_NAME = 'settings';
const FILES_STORE_NAME = 'files'; // 新增文件存储

// 请求持久化存储，支持大文件
async function requestPersistentStorage() {
    if (navigator.storage && navigator.storage.persist) {
        const isPersisted = await navigator.storage.persist();
        console.log(`持久化存储: ${isPersisted ? '已启用' : '未启用'}`);
        
        if (navigator.storage.estimate) {
            const estimate = await navigator.storage.estimate();
            const usedMB = (estimate.usage / 1024 / 1024).toFixed(2);
            const quotaMB = (estimate.quota / 1024 / 1024).toFixed(2);
            console.log(`存储空间: 已使用 ${usedMB}MB / 总配额 ${quotaMB}MB`);
        }
    }
}

// 初始化时请求存储权限
requestPersistentStorage();

function openDB() {
    return new Promise((resolve, reject) => {
        const request = indexedDB.open(DB_NAME, DB_VERSION);
        
        request.onupgradeneeded = (event) => {
            const db = event.target.result;
            
            // 配置存储
            if (!db.objectStoreNames.contains(STORE_NAME)) {
                db.createObjectStore(STORE_NAME);
            }
            
            // 文件存储（存储Blob对象）
            if (!db.objectStoreNames.contains(FILES_STORE_NAME)) {
                db.createObjectStore(FILES_STORE_NAME);
            }
            
            console.log('📦 数据库升级完成，支持Blob文件存储');
        };

        request.onsuccess = (event) => {
            resolve(event.target.result);
        };

        request.onerror = (event) => {
            console.error("IndexedDB error:", event.target.errorCode);
            reject('IndexedDB error: ' + event.target.errorCode);
        };
    });
}

async function saveConfigToDB(config) {
    const db = await openDB();
    return new Promise((resolve, reject) => {
        const transaction = db.transaction([STORE_NAME], 'readwrite');
        const store = transaction.objectStore(STORE_NAME);
        
        // 分块保存大数据，避免单次事务过大
        const CHUNK_SIZE = 50 * 1024 * 1024; // 50MB per chunk
        
        const request = store.put(config, 'config'); // key is 'config'

        request.onsuccess = () => {
            console.log('✅ 配置已保存到IndexedDB');
            resolve(true);
        };
        
        request.onerror = (e) => {
            console.error('❌ IndexedDB保存失败:', e.target.error);
            reject('Save failed: ' + (e.target.error?.message || 'Unknown error'));
        };
        
        transaction.onerror = (e) => {
            console.error('❌ 事务失败:', e.target.error);
            reject('Transaction failed: ' + (e.target.error?.message || 'Unknown error'));
        };
        
        transaction.onabort = (e) => {
            console.error('❌ 事务中止:', e.target.error);
            reject('Transaction aborted: ' + (e.target.error?.message || 'Unknown error'));
        };
    });
}

async function loadConfigFromDB() {
    const db = await openDB();
    return new Promise((resolve, reject) => {
        const transaction = db.transaction([STORE_NAME], 'readonly');
        const store = transaction.objectStore(STORE_NAME);
        const request = store.get('config');

        request.onsuccess = () => {
            resolve(request.result || null);
        };
        request.onerror = () => reject('Load failed');
    });
}

async function clearConfigDB() {
    const db = await openDB();
    return new Promise((resolve, reject) => {
        const transaction = db.transaction([STORE_NAME], 'readwrite');
        const store = transaction.objectStore(STORE_NAME);
        const request = store.delete('config');

        request.onsuccess = () => resolve(true);
        request.onerror = () => reject('Clear failed');
    });
}

// ============ 文件存储（Blob） ============

// 保存文件（作为Blob）
async function saveFileToDB(key, file) {
    const db = await openDB();
    return new Promise((resolve, reject) => {
        const transaction = db.transaction([FILES_STORE_NAME], 'readwrite');
        const store = transaction.objectStore(FILES_STORE_NAME);
        
        const fileData = {
            blob: file, // 直接存储File对象（继承自Blob）
            name: file.name,
            size: file.size,
            type: file.type,
            lastModified: file.lastModified
        };
        
        const request = store.put(fileData, key);        request.onsuccess = () => {
            console.log(`✅ 文件已保存到DB: ${key} (${(file.size / 1024 / 1024).toFixed(2)}MB)`);
            resolve(true);
        };
        
        request.onerror = (e) => {
            console.error(`❌ 文件保存失败: ${key}`, e.target.error);
            reject('File save failed: ' + (e.target.error?.message || 'Unknown error'));
        };
    });
}

// 读取文件（返回Blob URL）
async function loadFileFromDB(key) {
    const db = await openDB();
    return new Promise((resolve, reject) => {
        const transaction = db.transaction([FILES_STORE_NAME], 'readonly');
        const store = transaction.objectStore(FILES_STORE_NAME);
        const request = store.get(key);

        request.onsuccess = () => {
            const fileData = request.result;
            if (fileData && fileData.blob) {
                // 创建Blob URL
                const url = URL.createObjectURL(fileData.blob);
                console.log(`✅ 文件已加载: ${key} (${(fileData.size / 1024 / 1024).toFixed(2)}MB)`);
                resolve({
                    url: url,
                    name: fileData.name,
                    size: fileData.size,
                    type: fileData.type
                });
            } else {
                resolve(null);
            }
        };
        
        request.onerror = () => {
            console.error(`❌ 文件读取失败: ${key}`);
            reject('File load failed');
        };
    });
}

// 删除文件
async function deleteFileFromDB(key) {
    const db = await openDB();
    return new Promise((resolve, reject) => {
        const transaction = db.transaction([FILES_STORE_NAME], 'readwrite');
        const store = transaction.objectStore(FILES_STORE_NAME);
        const request = store.delete(key);

        request.onsuccess = () => {
            console.log(`🗑️ 文件已删除: ${key}`);
            resolve(true);
        };
        request.onerror = () => reject('File delete failed');
    });
}

// 获取所有文件的key
async function getAllFileKeys() {
    const db = await openDB();
    return new Promise((resolve, reject) => {
        const transaction = db.transaction([FILES_STORE_NAME], 'readonly');
        const store = transaction.objectStore(FILES_STORE_NAME);
        const request = store.getAllKeys();

        request.onsuccess = () => resolve(request.result || []);
        request.onerror = () => reject('Get keys failed');
    });
}
