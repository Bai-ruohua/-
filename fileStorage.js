// 本地文件存储管理
// 使用 Blob URL 直接引用本地文件，避免存储到 IndexedDB

const FileStorage = {
    // 存储 File 对象的引用
    localFiles: new Map(), // key: cardIndex, value: { file: File, url: string }
    
    // 添加文件
    addFile(key, file) {
        // 如果已有旧的URL，释放它
        if (this.localFiles.has(key)) {
            const old = this.localFiles.get(key);
            if (old.url) {
                URL.revokeObjectURL(old.url);
            }
        }
        
        // 创建新的 Blob URL
        const url = URL.createObjectURL(file);
        
        this.localFiles.set(key, {
            file: file,
            url: url,
            name: file.name,
            size: file.size,
            type: file.type
        });
        
        console.log(`✅ 文件已添加: ${file.name} (${(file.size / 1024 / 1024).toFixed(2)}MB)`);
        return url;
    },
    
    // 获取文件URL
    getFileUrl(key) {
        const item = this.localFiles.get(key);
        return item ? item.url : null;
    },
    
    // 获取文件信息
    getFileInfo(key) {
        return this.localFiles.get(key) || null;
    },
    
    // 移除文件
    removeFile(key) {
        if (this.localFiles.has(key)) {
            const item = this.localFiles.get(key);
            if (item.url) {
                URL.revokeObjectURL(item.url);
            }
            this.localFiles.delete(key);
            console.log(`🗑️ 文件已移除: ${item.name}`);
        }
    },
    
    // 清空所有文件
    clearAll() {
        this.localFiles.forEach((item, key) => {
            if (item.url) {
                URL.revokeObjectURL(item.url);
            }
        });
        this.localFiles.clear();
        console.log('🗑️ 所有本地文件引用已清空');
    },
    
    // 获取所有文件的摘要信息（用于提示）
    getSummary() {
        const files = [];
        this.localFiles.forEach((item, key) => {
            files.push({
                key: key,
                name: item.name,
                sizeMB: (item.size / 1024 / 1024).toFixed(2),
                type: item.type
            });
        });
        return files;
    }
};

// 页面关闭前清理 Blob URL
window.addEventListener('beforeunload', () => {
    FileStorage.clearAll();
});

// 暴露到全局
window.FileStorage = FileStorage;
