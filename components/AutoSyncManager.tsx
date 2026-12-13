import React, { useEffect, useState } from 'react';
import { pushToCloud } from '../utils/supabaseService';
import { SyncIcon, CheckCircleIcon } from './Icons';

const getErrorMessage = (error: unknown): string => {
    if (error instanceof Error) return error.message;
    if (error && typeof error === 'object' && 'message' in error && typeof error.message === 'string') {
        return error.message;
    }
    return String(error);
};

const AutoSyncManager: React.FC = () => {
    const [status, setStatus] = useState<'idle' | 'saving' | 'saved' | 'error' | 'pulling' | 'pulled'>('idle');
    const [lastSaved, setLastSaved] = useState<Date | null>(null);
    const [syncError, setSyncError] = useState('');

    // Pull from cloud on mount
    useEffect(() => {
        const syncFromCloud = async () => {
            const config = localStorage.getItem('supabase_config');
            if (!config) return;

            setStatus('pulling');
            try {
                // Dynamic import to avoid circular dependencies if any, though here it's fine
                const { pullFromCloud } = await import('../utils/supabaseService');
                const data = await pullFromCloud();

                if (data) {
                    if (data.revenue) {
                        localStorage.setItem('revenueData', JSON.stringify(data.revenue));
                    }
                    if (data.invoices) {
                        localStorage.setItem('invoicesData', JSON.stringify(data.invoices));
                    }
                    if (data.consignment) {
                        localStorage.setItem('consignmentData', JSON.stringify(data.consignment));
                    }
                    if (data.inventory) {
                        localStorage.setItem('shopInventoryData', JSON.stringify(data.inventory));
                    }
                    if (data.customersInfo) {
                        localStorage.setItem('customersInfoData', JSON.stringify(data.customersInfo));
                    }
                    if (data.accounts) {
                        localStorage.setItem('accountsData', JSON.stringify(data.accounts));
                    }
                    if (data.auditLogs) {
                        localStorage.setItem('auditLogsData', JSON.stringify(data.auditLogs));
                    }
                    window.dispatchEvent(new Event('storage'));
                    setStatus('pulled');
                    setTimeout(() => setStatus('idle'), 3000);
                } else {
                    setStatus('idle');
                }
            } catch (error) {
                console.error("Auto pull failed:", error);
                setSyncError(getErrorMessage(error));
                setStatus('error');
            }
        };

        syncFromCloud();
    }, []);

    useEffect(() => {
        let timeout: ReturnType<typeof setTimeout> | undefined;
        let isSyncing = false;
        let hasPendingChanges = false;

        const syncLatestData = async () => {
            if (isSyncing) {
                hasPendingChanges = true;
                return;
            }

            isSyncing = true;
            hasPendingChanges = false;
            setStatus('saving');
            setSyncError('');
            try {
                const revenue = JSON.parse(localStorage.getItem('revenueData') || '[]');
                const invoices = JSON.parse(localStorage.getItem('invoicesData') || '[]');
                const consignment = JSON.parse(localStorage.getItem('consignmentData') || '[]');
                const inventory = JSON.parse(localStorage.getItem('shopInventoryData') || '[]');
                const customersInfo = JSON.parse(localStorage.getItem('customersInfoData') || '[]');
                const accounts = JSON.parse(localStorage.getItem('accountsData') || '[]');
                const auditLogs = JSON.parse(localStorage.getItem('auditLogsData') || '[]');

                await pushToCloud({ revenue, invoices, consignment, inventory, customersInfo, accounts, auditLogs });

                setStatus('saved');
                setLastSaved(new Date());
                setTimeout(() => setStatus('idle'), 3000);
            } catch (error) {
                console.error("Auto sync failed:", error);
                setSyncError(getErrorMessage(error));
                setStatus('error');
            } finally {
                isSyncing = false;
                if (hasPendingChanges) {
                    if (timeout) clearTimeout(timeout);
                    timeout = setTimeout(() => void syncLatestData(), 300);
                }
            }
        };

        const handleDataChange = (e: Event) => {
            const customEvent = e as CustomEvent;
            const key = customEvent.detail?.key;

            // Only sync if these specific data keys change
            const watchedKeys = ['revenueData', 'invoicesData', 'consignmentData', 'shopInventoryData', 'customersInfoData', 'accountsData', 'auditLogsData'];
            if (!key || !watchedKeys.includes(key)) return;

            // Check if Cloud is configured
            const config = localStorage.getItem('supabase_config');
            if (!config) return;

            hasPendingChanges = true;
            setStatus('saving');
            if (timeout) clearTimeout(timeout);
            timeout = setTimeout(() => void syncLatestData(), 1000);
        };

        window.addEventListener('local-data-change', handleDataChange);

        return () => {
            window.removeEventListener('local-data-change', handleDataChange);
            if (timeout) clearTimeout(timeout);
        };
    }, []);

    if (status === 'idle' && !lastSaved) return null;

    return (
        <div className="fixed bottom-4 right-4 z-50 pointer-events-none">
            <div className={`
                flex items-center gap-2 px-4 py-2 rounded-full shadow-lg transition-all duration-300 transform
                ${status === 'saving' || status === 'pulling' ? 'bg-blue-600 text-white translate-y-0 opacity-100' : ''}
                ${status === 'saved' || status === 'pulled' ? 'bg-green-600 text-white translate-y-0 opacity-100' : ''}
                ${status === 'error' ? 'bg-red-600 text-white translate-y-0 opacity-100' : ''}
                ${status === 'idle' ? 'translate-y-10 opacity-0' : ''}
            `}>
                {status === 'saving' && (
                    <>
                        <SyncIcon className="animate-spin w-4 h-4" />
                        <span className="text-xs font-bold">Đang lưu...</span>
                    </>
                )}
                {status === 'saved' && (
                    <>
                        <CheckCircleIcon className="w-4 h-4" />
                        <span className="text-xs font-bold">Đã lưu tự động</span>
                    </>
                )}
                {status === 'pulling' && (
                    <>
                        <SyncIcon className="animate-spin w-4 h-4" />
                        <span className="text-xs font-bold">Đang đồng bộ từ Cloud...</span>
                    </>
                )}
                {status === 'pulled' && (
                    <>
                        <CheckCircleIcon className="w-4 h-4" />
                        <span className="text-xs font-bold">Đã đồng bộ từ Cloud</span>
                    </>
                )}
                {status === 'error' && (
                    <>
                        <SyncIcon className="w-4 h-4" />
                        <span className="max-w-sm break-words text-xs font-bold">
                            Lỗi Cloud: {syncError || 'Không thể đồng bộ dữ liệu.'}
                        </span>
                    </>
                )}
            </div>
        </div>
    );
};

export default AutoSyncManager;
