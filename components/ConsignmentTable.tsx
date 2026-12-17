import React, { useState, useMemo, useRef, useEffect } from 'react';
import useLocalStorage from '../hooks/useLocalStorage';
import { ConsignmentItem, ConsignmentStatus, RevenueEntry, RevenueStatus } from '../types';
import { PlusIcon, EditIcon, TrashIcon, PdfIcon, UploadIcon, CheckCircleIcon, TrashIcon as ClearIcon, SearchIcon, CameraIcon } from './Icons';
import ConsignmentModal from './ConsignmentModal';
import ImportModal from './ImportModal';
import { transformToConsignmentData } from '../utils/importer';
import { generateConsignmentTemplate } from '../utils/templateGenerator';
import { generateConsignmentPDF } from '../utils/pdfGenerator';
import ColumnToggler from './ColumnToggler';
import html2canvas from 'html2canvas';
import { useAuditLog } from '../hooks/useAuditLog';
import StoredImage from './StoredImage';

const initialData: ConsignmentItem[] = [];
const GROUPS_PER_PAGE = 5; // Number of customer groups per page

type GroupedItems = {
    [customerName: string]: ConsignmentItem[];
}

const CONSIGNMENT_COLUMNS = [
    { key: 'stt', label: 'STT' },
    { key: 'productName', label: 'Sản Phẩm' },
    { key: 'consignmentPrice', label: 'Giá Bán' },
    { key: 'quantity', label: 'SL' },
    { key: 'consignmentFee', label: 'Phí %' },
    { key: 'amountAfterFee', label: 'Tiền nhận lại' },
    { key: 'status', label: 'Trạng Thái' },
    { key: 'note', label: 'NOTE' },
    { key: 'actions', label: 'Hành động' },
];

const ConsignmentTable: React.FC = () => {
    const [items, setItems] = useLocalStorage<ConsignmentItem[]>('consignmentData', initialData);
    const [revenueData, setRevenueData] = useLocalStorage<RevenueEntry[]>('revenueData', []);
    const [isModalOpen, setIsModalOpen] = useState(false);
    const [isImportModalOpen, setIsImportModalOpen] = useState(false);
    const [editingItem, setEditingItem] = useState<ConsignmentItem | null>(null);
    const [currentPage, setCurrentPage] = useState(1);
    const [searchTerm, setSearchTerm] = useState('');
    const [visibleColumns, setVisibleColumns] = useLocalStorage<string[]>('consignmentVisibleColumns', CONSIGNMENT_COLUMNS.map(c => c.key));
    const [selectedIds, setSelectedIds] = useState<string[]>([]);

    const currentUserData = window.localStorage.getItem('currentUser');
    const currentUser = currentUserData ? JSON.parse(currentUserData) : null;
    const isAdmin = currentUser?.role === 'ADMIN';

    const logAction = useAuditLog();

    const receiptRef = useRef<HTMLDivElement>(null);
    const [exportingConsignor, setExportingConsignor] = useState<{ name: string, items: ConsignmentItem[] } | null>(null);

    useEffect(() => {
        const handleOpenAddConsignment = () => {
            setEditingItem(null);
            setIsModalOpen(true);
        };
        window.addEventListener('openAddConsignment', handleOpenAddConsignment);
        return () => window.removeEventListener('openAddConsignment', handleOpenAddConsignment);
    }, []);

    useEffect(() => {
        const handleExportImage = async () => {
            if (exportingConsignor && receiptRef.current) {
                try {
                    const canvas = await html2canvas(receiptRef.current, { backgroundColor: null, scale: 2 });
                    
                    canvas.toBlob((blob) => {
                        if (!blob) return;

                        const url = URL.createObjectURL(blob);
                        const link = document.createElement('a');
                        link.download = `Bao_Cao_Ky_Gui_${exportingConsignor.name.replace(/[^a-zA-Z0-9]/g, '_')}.png`;
                        link.href = url;
                        link.click();
                        URL.revokeObjectURL(url);

                        try {
                            const item = new window.ClipboardItem({ 'image/png': blob });
                            navigator.clipboard.write([item]).then(() => {
                                alert(`Đã TẢI ẢNH BÁO CÁO KÝ GỬI và COPY SẴN VÀO BỘ NHỚ!\nBây giờ bạn chỉ cần sang Zalo của "${exportingConsignor.name}" và nhấn Ctrl+V (hoặc Paste) để dán ảnh vào khung chat!`);
                            }).catch(() => {
                                alert(`Ảnh báo cáo ký gửi của "${exportingConsignor.name}" đã được tải về máy thành công!`);
                            });
                        } catch (e) {
                            alert(`Ảnh báo cáo ký gửi của "${exportingConsignor.name}" đã được tải về máy thành công!`);
                        }
                    }, 'image/png');
                } catch (error) {
                    console.error("Lỗi xuất ảnh:", error);
                    alert("Có lỗi xảy ra khi tạo ảnh báo cáo!");
                } finally {
                    setExportingConsignor(null);
                }
            }
        };

        if (exportingConsignor) {
            setTimeout(handleExportImage, 200);
        }
    }, [exportingConsignor]);

    const groupedItems = useMemo(() => {
        return items.reduce((acc, item) => {
            (acc[item.customerName] = acc[item.customerName] || []).push(item);
            return acc;
        }, {} as GroupedItems);
    }, [items]);

    const groupedEntries = useMemo(() => Object.entries(groupedItems) as [string, ConsignmentItem[]][], [groupedItems]);

    const filteredEntries = useMemo(() => {
        if (!searchTerm.trim()) {
            return groupedEntries;
        }
        const lowercasedTerm = searchTerm.toLowerCase();
        return groupedEntries.filter(([customerName]) =>
            customerName.toLowerCase().includes(lowercasedTerm)
        );
    }, [groupedEntries, searchTerm]);

    const totalPages = Math.ceil(filteredEntries.length / GROUPS_PER_PAGE);

    const paginatedEntries = useMemo(() => {
        const startIndex = (currentPage - 1) * GROUPS_PER_PAGE;
        return filteredEntries.slice(startIndex, startIndex + GROUPS_PER_PAGE);
    }, [filteredEntries, currentPage]);

    // Reset to page 1 if search term changes
    useEffect(() => {
        if (currentPage !== 1) {
            setCurrentPage(1);
        }
    }, [searchTerm]);

    // Reset to page 1 if data changes make the current page invalid
    useEffect(() => {
        if (currentPage > totalPages && totalPages > 0) {
            setCurrentPage(1);
        }
    }, [currentPage, totalPages]);


    const toggleSelectOne = (id: string, e?: React.MouseEvent) => {
        if (e) e.stopPropagation();
        if (selectedIds.includes(id)) {
            setSelectedIds(prev => prev.filter(i => i !== id));
        } else {
            setSelectedIds(prev => [...prev, id]);
        }
    };

    const toggleSelectGroup = (customerItems: ConsignmentItem[]) => {
        const itemIds = customerItems.map(i => i.id);
        const allSelected = itemIds.every(id => selectedIds.includes(id));

        if (allSelected) {
            setSelectedIds(prev => prev.filter(id => !itemIds.includes(id)));
        } else {
            setSelectedIds(prev => {
                const newIds = [...prev];
                itemIds.forEach(id => {
                    if (!newIds.includes(id)) newIds.push(id);
                });
                return newIds;
            });
        }
    };

    const handleBulkStatusChange = (newStatus: ConsignmentStatus) => {
        if (selectedIds.length === 0) return;

        const confirmMsg = `Bạn có chắc muốn đổi trạng thái ${selectedIds.length} mục ký gửi thành "${newStatus}"?`;

        if (window.confirm(confirmMsg)) {
            logAction('KY_GUI', 'Đổi trạng thái hàng loạt', `${selectedIds.length} mục -> ${newStatus}`);
            setItems(prev => prev.map(item =>
                selectedIds.includes(item.id) ? { ...item, status: newStatus } : item
            ));
            setSelectedIds([]);
        }
    };

    const handleOpenModal = (item: ConsignmentItem | null = null) => {
        setEditingItem(item);
        setIsModalOpen(true);
    };

    const handleCloseModal = () => {
        setIsModalOpen(false);
        setEditingItem(null);
    };

    const handleSave = (itemsToSave: ConsignmentItem[]) => {
        if (editingItem) {
            const item = itemsToSave[0];
            logAction('KY_GUI', 'Cập nhật mục ký gửi', `Sản phẩm: ${item.productName}`);
            
            // Sync with Revenue and Invoices
            try {
                const currentRevenueRaw = window.localStorage.getItem('revenueData');
                if (currentRevenueRaw) {
                    let currentRevenue: RevenueEntry[] = JSON.parse(currentRevenueRaw);
                    let revenueChanged = false;
                    currentRevenue = currentRevenue.map(rev => {
                        const isMatch = rev.consignmentItemId === item.id || 
                            (rev.consignor === editingItem.customerName && rev.productName === editingItem.productName && rev.retailPrice === editingItem.consignmentPrice);
                        if (isMatch) {
                            revenueChanged = true;
                            if (rev.productName.startsWith('Phí ký gửi: ')) {
                                return { ...rev, productName: `Phí ký gửi: ${item.productName}`, consignor: item.customerName };
                            }
                            return { ...rev, productName: item.productName, consignor: item.customerName, costPrice: item.consignmentPrice, consignmentItemId: item.id };
                        }
                        return rev;
                    });
                    if (revenueChanged) {
                        window.localStorage.setItem('revenueData', JSON.stringify(currentRevenue));
                    }
                }

                const currentInvoicesRaw = window.localStorage.getItem('invoicesData');
                if (currentInvoicesRaw) {
                    let currentInvoices: any[] = JSON.parse(currentInvoicesRaw);
                    let invoicesChanged = false;
                    currentInvoices = currentInvoices.map(inv => {
                        const newItems = inv.items.map((invItem: any) => {
                            if (invItem.consignmentItemId === item.id || (invItem.productName === editingItem.productName && invItem.sellingPrice === editingItem.consignmentPrice)) {
                                invoicesChanged = true;
                                return { ...invItem, productName: item.productName, sellingPrice: item.consignmentPrice, consignmentItemId: item.id };
                            }
                            return invItem;
                        });
                        return { ...inv, items: newItems };
                    });
                    if (invoicesChanged) {
                        window.localStorage.setItem('invoicesData', JSON.stringify(currentInvoices));
                    }
                }
                window.dispatchEvent(new Event('storage'));
            } catch (e) {
                console.error("Lỗi đồng bộ khi cập nhật item ký gửi:", e);
            }

            setItems(prev => prev.map(i => i.id === item.id ? item : i));
        } else {
            logAction('KY_GUI', 'Thêm mới ký gửi', `Đã thêm ${itemsToSave.length} mục`);
            setItems(prev => [...prev, ...itemsToSave]);
        }
        handleCloseModal();
    };

    const handleDelete = (id: string) => {
        if (!isAdmin) {
            alert('Bạn không có quyền thực hiện chức năng xóa!');
            return;
        }
        if (window.confirm('Bạn có chắc chắn muốn xóa mục ký gửi này?')) {
            const item = items.find(i => i.id === id);
            logAction('KY_GUI', 'Xóa mục ký gửi', item ? `${item.productName} (Khách: ${item.customerName})` : '');
            setItems(prev => prev.filter(i => i.id !== id));
        }
    };

    const handleDeleteCustomer = (customerName: string) => {
        if (!isAdmin) {
            alert('Bạn không có quyền thực hiện chức năng xóa!');
            return;
        }
        if (window.confirm(`Bạn có chắc chắn muốn xóa TẤT CẢ các mục ký gửi của khách hàng "${customerName}" không? Hành động này không thể hoàn tác.`)) {
            logAction('KY_GUI', 'Xóa mọi ký gửi của khách', `Khách: ${customerName}`);
            setItems(prevItems => prevItems.filter(item => item.customerName !== customerName));
        }
    };

    const handleClearAll = () => {
        if (!isAdmin) {
            alert('Bạn không có quyền thực hiện chức năng xóa!');
            return;
        }
        if (window.confirm('Bạn có chắc chắn muốn xóa TẤT CẢ dữ liệu ký gửi không? Hành động này không thể hoàn tác.')) {
            logAction('KY_GUI', 'Xóa toàn bộ ký gửi', '');
            setItems([]);
        }
    };

    const toggleSelectAll = () => {
        // Flatten all items currently visible (filtered)
        const allVisibleItems = filteredEntries.flatMap(([_, items]) => items);
        if (selectedIds.length === allVisibleItems.length) {
            setSelectedIds([]);
        } else {
            setSelectedIds(allVisibleItems.map(i => i.id));
        }
    };

    const handleBulkDelete = () => {
        if (!isAdmin) {
            alert('Bạn không có quyền thực hiện chức năng xóa!');
            return;
        }
        if (window.confirm(`Bạn có chắc muốn xóa ${selectedIds.length} mục ký gửi đã chọn?`)) {
            logAction('KY_GUI', 'Xóa ký gửi hàng loạt', `SLL: ${selectedIds.length}`);
            setItems(prev => prev.filter(i => !selectedIds.includes(i.id)));
            setSelectedIds([]);
        }
    };

    const handleImport = async (file: File) => {
        try {
            const newData = await transformToConsignmentData(file);
            logAction('KY_GUI', 'Nhập dữ liệu', `Đã nhập ${newData.length} mục mới`);
            setItems(prev => [...prev, ...newData]);
            alert(`Đã nhập thành công ${newData.length} mục ký gửi mới!`);
        } catch (error: any) {
            alert(`Lỗi: ${error.message}`);
        }
    };

    const importInstructions = (
        <ul className="list-disc list-inside space-y-1 text-xs">
            <li>File phải là định dạng Excel (.xlsx, .csv).</li>
            <li>Các cột bắt buộc: <strong>Tên Khách Hàng, Tên Sản Phẩm, Giá Gửi Bán</strong>.</li>
            <li>Trạng thái: "Còn hàng", "Mới cọc", "Đã bán".</li>
        </ul>
    );

    const formatCurrency = (amount: number) => {
        return new Intl.NumberFormat('vi-VN', { style: 'currency', currency: 'VND' }).format(amount);
    };

    const handleExportConsignmentPdf = (customerName: string, customerItems: ConsignmentItem[]) => {
        generateConsignmentPDF(customerName, customerItems);
    };

    const getStatusRowClass = (status: ConsignmentStatus) => {
        switch (status) {
            case ConsignmentStatus.SOLD:
                return 'bg-yellow-100 text-yellow-900';
            case ConsignmentStatus.DEPOSITED:
                return 'bg-green-100 text-green-900';
            case ConsignmentStatus.IN_STOCK:
                return 'bg-white text-gray-800';
            case ConsignmentStatus.RETURNED:
                return 'bg-red-100 text-red-900';
            default:
                return 'bg-white';
        }
    };

    const getStatusBadge = (status: ConsignmentStatus) => {
        switch (status) {
            case ConsignmentStatus.SOLD:
                return <span className="px-2 inline-flex text-[10px] leading-5 font-black uppercase rounded-full bg-yellow-300 text-yellow-900 border border-yellow-400">Đã bán</span>;
            case ConsignmentStatus.DEPOSITED:
                return <span className="px-2 inline-flex text-[10px] leading-5 font-black uppercase rounded-full bg-green-300 text-green-900 border border-green-400">Mới cọc</span>;
            case ConsignmentStatus.IN_STOCK:
                return <span className="px-2 inline-flex text-[10px] leading-5 font-black uppercase rounded-full bg-gray-100 text-gray-500 border border-gray-200">Còn hàng</span>;
            case ConsignmentStatus.RETURNED:
                return <span className="px-2 inline-flex text-[10px] leading-5 font-black uppercase rounded-full bg-red-300 text-red-900 border border-red-400">Trả hàng</span>;
            default:
                return <span className="px-2 inline-flex text-[10px] leading-5 font-black uppercase rounded-full bg-gray-100 text-gray-800">{status}</span>;
        }
    };

    const calculateSummary = (customerItems: ConsignmentItem[]) => {
        const getEffectiveQty = (item: ConsignmentItem) => {
            if (item.isFee) return 1;
            if (item.soldQuantity !== undefined && item.soldQuantity > 0) return item.soldQuantity;
            if ((item.status === ConsignmentStatus.SOLD || item.status === ConsignmentStatus.DEPOSITED) && item.quantity === 0) {
                return 1;
            }
            return item.quantity;
        };

        const soldItems = customerItems.filter(i => i.status === ConsignmentStatus.SOLD && !i.isFee).reduce((sum, item) => sum + getEffectiveQty(item), 0);
        const depositedItems = customerItems.filter(i => i.status === ConsignmentStatus.DEPOSITED && !i.isFee).reduce((sum, item) => sum + getEffectiveQty(item), 0);
        const returnedItems = customerItems.filter(i => i.status === ConsignmentStatus.RETURNED && !i.isFee).reduce((sum, item) => sum + item.quantity, 0);
        const inStockItems = customerItems.filter(i => i.status === ConsignmentStatus.IN_STOCK && !i.isFee).reduce((sum, item) => sum + item.quantity, 0);
        const totalItems = soldItems + depositedItems + returnedItems + inStockItems;
        
        const totalTransferAmount = customerItems.filter(i => i.status === ConsignmentStatus.SOLD)
            .reduce((sum, item) => sum + (item.isFee ? -item.consignmentPrice : (item.consignmentPrice * (1 - item.consignmentFee / 100)) * getEffectiveQty(item)), 0);

        const totalValueSold = customerItems.filter(i => i.status === ConsignmentStatus.SOLD && !i.isFee)
            .reduce((sum, item) => sum + item.consignmentPrice * getEffectiveQty(item), 0);

        return { totalItems, soldItems, depositedItems, returnedItems, inStockItems, totalValueSold, totalTransferAmount };
    };

    const handleSettle = (customerName: string, customerItems: ConsignmentItem[]) => {
        if (!isAdmin) {
            alert('Chỉ Admin mới có quyền thanh toán!');
            return;
        }
        const summary = calculateSummary(customerItems);
        if (summary.soldItems === 0) {
            alert(`Khách hàng ${customerName} không có sản phẩm nào "Đã bán" để thanh toán.`);
            return;
        }

        const confirmationMessage = `
            Bạn có chắc chắn muốn thanh toán cho khách hàng "${customerName}"?

            - Số sản phẩm đã bán: ${summary.soldItems}
            - Tổng số tiền chuyển lại: ${formatCurrency(summary.totalTransferAmount)}
            - Lợi nhuận cửa hàng (Phí): ${formatCurrency(summary.totalValueSold - summary.totalTransferAmount)}

            Hành động này sẽ:
            XÓA các sản phẩm "Đã bán" khỏi danh sách.
        `;

        if (window.confirm(confirmationMessage)) {
            logAction('KY_GUI', 'Thanh toán người bán', `Khách: ${customerName}, Tiền: ${formatCurrency(summary.totalTransferAmount)}`);

            // Remove settled items
            setItems(prevItems => prevItems.filter(item => {
                return item.customerName !== customerName || item.status !== ConsignmentStatus.SOLD;
            }));

            alert(`Đã thanh toán thành công!`);
        }
    };

    return (
        <div className="bg-white p-4 sm:p-6 rounded-lg shadow-lg">
            {/* Mobile-optimized Header/Toolbar */}
            <div className="flex flex-col md:flex-row justify-between items-start md:items-center mb-4 sm:mb-6 gap-3 sm:gap-4">
                <div className="flex items-center justify-between w-full md:w-auto">
                    <h2 className="text-xl sm:text-2xl font-bold text-gray-800">Khách ký gửi</h2>
                    {/* Mobile Add Button */}
                    <button onClick={() => handleOpenModal()} className="md:hidden bg-primary text-white p-2 rounded-xl hover:bg-primary-700 transition-colors shadow-sm"><PlusIcon className="w-5 h-5" /></button>
                </div>

                <div className="flex flex-col sm:flex-row gap-2 sm:gap-3 w-full md:flex-1 md:justify-end items-stretch sm:items-center">
                    <div className="flex items-center gap-2 w-full sm:w-auto">
                        <div className="flex items-center gap-2 bg-gray-50 px-3 py-2 rounded-lg border border-gray-100 shadow-sm shrink-0">
                            <input
                                type="checkbox"
                                checked={items.length > 0 && selectedIds.length === items.length}
                                onChange={toggleSelectAll}
                                className="rounded border-gray-300 text-primary focus:ring-primary h-4 w-4"
                            />
                            <span className="text-[10px] font-bold text-gray-500 uppercase tracking-tighter whitespace-nowrap">Chọn hết</span>
                        </div>
                        <div className="relative flex-1 sm:max-w-xs">
                            <input
                                type="text"
                                placeholder="Tìm tên khách..."
                                value={searchTerm}
                                onChange={(e) => setSearchTerm(e.target.value)}
                                className="w-full px-3 py-2 rounded-lg border-gray-200 focus:ring-primary focus:border-primary text-sm shadow-sm pl-8"
                            />
                            <div className="absolute inset-y-0 left-0 pl-2.5 flex items-center pointer-events-none">
                                <SearchIcon className="h-4 w-4 text-gray-400" />
                            </div>
                        </div>
                    </div>

                    <div className="flex items-center gap-2 overflow-x-auto pb-1 sm:pb-0 justify-between sm:justify-start">
                        {isAdmin && (
                            <button onClick={handleClearAll} className="hidden lg:flex text-red-500 hover:text-red-700 text-[10px] items-center gap-1 font-black bg-red-50 px-2 py-1 rounded border border-red-100 uppercase whitespace-nowrap">
                                <ClearIcon className="w-3 h-3" /> Xóa sạch
                            </button>
                        )}

                        {selectedIds.length > 0 && (
                            <div className="flex items-center gap-1.5 bg-blue-50 p-1 rounded-xl border border-blue-200">
                                <span className="text-[9px] font-black text-blue-600 px-1 uppercase">Đổi {selectedIds.length} mục:</span>
                                <button onClick={() => handleBulkStatusChange(ConsignmentStatus.IN_STOCK)} className="text-[9px] font-bold bg-white text-gray-700 px-1.5 py-1 rounded border border-gray-200 hover:bg-gray-50 uppercase shadow-sm">Còn hàng</button>
                                <button onClick={() => handleBulkStatusChange(ConsignmentStatus.DEPOSITED)} className="text-[9px] font-bold bg-white text-green-700 px-1.5 py-1 rounded border border-green-200 hover:bg-green-50 uppercase shadow-sm">Mới cọc</button>
                                <button onClick={() => handleBulkStatusChange(ConsignmentStatus.SOLD)} className="text-[9px] font-bold bg-white text-yellow-700 px-1.5 py-1 rounded border border-yellow-200 hover:bg-yellow-50 uppercase shadow-sm">Đã bán</button>
                                <button onClick={() => handleBulkStatusChange(ConsignmentStatus.RETURNED)} className="text-[9px] font-bold bg-white text-red-700 px-1.5 py-1 rounded border border-red-200 hover:bg-red-50 uppercase shadow-sm">Trả hàng</button>
                            </div>
                        )}

                        {selectedIds.length > 0 && isAdmin && (
                            <button onClick={handleBulkDelete} className="bg-red-50 text-red-600 px-3 py-2 rounded-xl border border-red-200 hover:bg-red-100 transition-colors shadow-sm font-bold text-xs flex items-center gap-1 whitespace-nowrap">
                                <TrashIcon className="w-4 h-4" /> ({selectedIds.length})
                            </button>
                        )}

                        <div className="hidden md:block">
                            <ColumnToggler columns={CONSIGNMENT_COLUMNS} visibleColumns={visibleColumns} onToggle={setVisibleColumns} />
                        </div>

                        <button onClick={() => setIsImportModalOpen(true)} className="flex items-center gap-1 bg-blue-50 text-blue-600 px-3 py-2 rounded-xl hover:bg-blue-100 transition-colors shadow-sm font-bold text-xs whitespace-nowrap">
                            <UploadIcon className="w-4 h-4" />
                            <span>Excel</span>
                        </button>
                        <button onClick={() => handleOpenModal()} className="hidden md:flex items-center gap-1 bg-primary text-white px-3 py-2 rounded-xl hover:bg-primary-700 transition-colors shadow-sm font-bold text-xs whitespace-nowrap">
                            <PlusIcon className="w-4 h-4" />
                            <span>Thêm Mới</span>
                        </button>
                    </div>
                </div>
            </div>

            <div className="space-y-6 sm:space-y-10">
                {paginatedEntries.length > 0 ? paginatedEntries.map(([customerName, customerItems]) => {
                    const summary = calculateSummary(customerItems);
                    const isAllSelected = customerItems.every(i => selectedIds.includes(i.id)) && customerItems.length > 0;

                    return (
                        <div key={customerName} className="border border-gray-200 rounded-2xl p-4 sm:p-5 shadow-sm bg-white overflow-hidden">
                            {/* Customer Header */}
                            <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center mb-4 gap-3 bg-gray-50/50 -mx-4 -mt-4 p-4 sm:mx-0 sm:mt-0 sm:bg-transparent sm:p-0">
                                <h3 className="text-lg sm:text-xl font-black text-primary flex items-center gap-2">
                                    <span className="bg-primary/10 p-1.5 rounded-lg"><PdfIcon className="w-4 h-4 sm:w-5 sm:h-5" /></span>
                                    <span className="truncate max-w-[200px] sm:max-w-none">{customerName}</span>
                                </h3>
                                <div className="flex items-center gap-2 flex-wrap w-full sm:w-auto">
                                    <button
                                        onClick={() => handleExportConsignmentPdf(customerName, customerItems)}
                                        className="flex-1 sm:flex-none justify-center flex items-center gap-1 text-[10px] sm:text-[11px] font-black uppercase bg-green-50 text-green-700 border border-green-200 px-2 sm:px-3 py-2 rounded-xl hover:bg-green-100 transition-colors shadow-sm"
                                    >
                                        <PdfIcon className="w-3.5 h-3.5" />
                                        <span>PDF</span>
                                    </button>
                                    <button
                                        onClick={() => setExportingConsignor({ name: customerName, items: customerItems })}
                                        className="flex-1 sm:flex-none justify-center flex items-center gap-1 text-[10px] sm:text-[11px] font-black uppercase bg-purple-50 text-purple-700 border border-purple-200 px-2 sm:px-3 py-2 rounded-xl hover:bg-purple-100 transition-colors shadow-sm"
                                    >
                                        <CameraIcon className="w-3.5 h-3.5" />
                                        <span>Ảnh</span>
                                    </button>
                                    {summary.soldItems > 0 && isAdmin && (
                                        <button
                                            onClick={() => handleSettle(customerName, customerItems)}
                                            className="flex-1 sm:flex-none justify-center flex items-center gap-1 text-[10px] sm:text-[11px] font-black uppercase bg-purple-600 text-white px-2 sm:px-3 py-2 rounded-xl hover:bg-purple-700 transition-colors shadow-sm"
                                        >
                                            <CheckCircleIcon className="w-3.5 h-3.5" />
                                            <span>Thanh toán</span>
                                        </button>
                                    )}
                                    {isAdmin && (
                                        <button
                                            onClick={() => handleDeleteCustomer(customerName)}
                                            className="flex-none flex items-center gap-2 text-[10px] sm:text-[11px] font-black uppercase bg-red-50 text-red-600 px-3 py-2 rounded-xl hover:bg-red-600 hover:text-white transition-colors border border-red-100"
                                            title="Xóa khách này"
                                        >
                                            <TrashIcon className="w-3.5 h-3.5" />
                                            <span className="hidden sm:inline">Xóa Khách</span>
                                        </button>
                                    )}
                                </div>
                            </div>

                            {/* Desktop Table View */}
                            <div className="hidden md:block overflow-x-auto border rounded-xl mb-4 shadow-inner">
                                <table className="min-w-full divide-y divide-gray-200">
                                    <thead className="bg-gray-100">
                                        <tr>
                                            <th className="px-4 py-3 w-8 text-center">
                                                <input
                                                    type="checkbox"
                                                    checked={isAllSelected}
                                                    onChange={() => {
                                                        if (isAllSelected) {
                                                            setSelectedIds(prev => prev.filter(id => !customerItems.map(i => i.id).includes(id)));
                                                        } else {
                                                            const newIds = customerItems.map(i => i.id).filter(id => !selectedIds.includes(id));
                                                            setSelectedIds(prev => [...prev, ...newIds]);
                                                        }
                                                    }}
                                                    className="rounded border-gray-300 text-primary focus:ring-primary"
                                                />
                                            </th>
                                            {CONSIGNMENT_COLUMNS.map(col => visibleColumns.includes(col.key) && (
                                                <th key={col.key} className="px-4 py-3 text-left text-[10px] font-black text-gray-400 uppercase tracking-widest">{col.label}</th>
                                            ))}
                                        </tr>
                                    </thead>
                                    <tbody className="bg-white divide-y divide-gray-100">
                                        {customerItems.map((item, index) => {
                                            const amountAfterFee = item.isFee ? -item.consignmentPrice : (item.consignmentPrice * (1 - item.consignmentFee / 100));
                                            const isSelected = selectedIds.includes(item.id);
                                            const effectiveQty = (item.status === ConsignmentStatus.SOLD || item.status === ConsignmentStatus.DEPOSITED)
                                                ? (item.soldQuantity || (item.quantity === 0 ? 1 : item.quantity))
                                                : item.quantity;

                                            return (
                                                <tr key={item.id} className={`${getStatusRowClass(item.status)} hover:opacity-95 transition-opacity ${isSelected ? 'ring-2 ring-inset ring-blue-400 bg-blue-50' : ''}`}>
                                                    <td className="px-4 py-3 text-center">
                                                        <input
                                                            type="checkbox"
                                                            checked={isSelected}
                                                            onChange={() => toggleSelectOne(item.id)}
                                                            className="rounded border-gray-300 text-primary focus:ring-primary"
                                                        />
                                                    </td>
                                                    {visibleColumns.includes('stt') && (
                                                        <td className="px-4 py-3 text-center font-bold text-xs text-gray-500">{index + 1}</td>
                                                    )}
                                                    {visibleColumns.includes('productName') && (
                                                        <td className="px-4 py-3">
                                                            <div className="flex items-center gap-3">
                                                                {item.imageUrl ? (
                                                                    <StoredImage src={item.imageUrl} alt={item.productName} className="w-8 h-8 rounded object-cover border border-gray-200 shrink-0" />
                                                                ) : (
                                                                    <div className="w-8 h-8 bg-gray-50 rounded border border-gray-200 flex items-center justify-center shrink-0">
                                                                        <span className="text-[8px] text-gray-400 text-center leading-tight">Chưa có<br/>ảnh</span>
                                                                    </div>
                                                                )}
                                                                <span className="text-xs font-bold max-w-[200px] block truncate" title={item.productName}>{item.productName}</span>
                                                            </div>
                                                        </td>
                                                    )}
                                                    {visibleColumns.includes('consignmentPrice') && <td className="px-4 py-3 whitespace-nowrap text-xs font-medium">{formatCurrency(item.consignmentPrice)}</td>}
                                                    {visibleColumns.includes('quantity') && <td className="px-4 py-3 whitespace-nowrap text-xs text-center font-black">{item.isFee ? '-' : effectiveQty}</td>}
                                                    {visibleColumns.includes('consignmentFee') && <td className="px-4 py-3 whitespace-nowrap text-xs italic opacity-60">{item.isFee ? '-' : `${item.consignmentFee}%`}</td>}
                                                    {visibleColumns.includes('amountAfterFee') && <td className={`px-4 py-3 whitespace-nowrap text-xs font-black ${item.isFee ? 'text-red-600' : 'text-blue-700'}`}>{formatCurrency(amountAfterFee)}</td>}
                                                    {visibleColumns.includes('status') && <td className="px-4 py-3 whitespace-nowrap text-xs">{item.isFee ? <span className="text-[10px] font-black uppercase text-red-500">Phí</span> : getStatusBadge(item.status)}</td>}
                                                    {visibleColumns.includes('note') && <td className="px-4 py-3 text-xs text-gray-500 italic max-w-[150px] whitespace-pre-wrap break-words" title={item.note}>{item.note || '-'}</td>}
                                                    {visibleColumns.includes('actions') && <td className="px-4 py-3 whitespace-nowrap text-xs">
                                                        <div className="flex gap-1">
                                                            <button onClick={() => handleOpenModal(item)} className="p-1.5 hover:bg-white rounded-lg text-primary-600 transition-colors border border-transparent hover:border-primary-100"><EditIcon className="w-4 h-4" /></button>
                                                            {isAdmin && <button onClick={() => handleDelete(item.id)} className="p-1.5 hover:bg-white rounded-lg text-red-600 transition-colors border border-transparent hover:border-red-100"><TrashIcon className="w-4 h-4" /></button>}
                                                        </div>
                                                    </td>}
                                                </tr>
                                            )
                                        })}
                                    </tbody>
                                </table>
                            </div>

                            {/* Mobile Card View */}
                            <div className="md:hidden space-y-3 mb-4">
                                <div className="flex items-center gap-2 mb-2 px-1">
                                    <input
                                        type="checkbox"
                                        checked={isAllSelected}
                                        onChange={() => {
                                            if (isAllSelected) {
                                                setSelectedIds(prev => prev.filter(id => !customerItems.map(i => i.id).includes(id)));
                                            } else {
                                                const newIds = customerItems.map(i => i.id).filter(id => !selectedIds.includes(id));
                                                setSelectedIds(prev => [...prev, ...newIds]);
                                            }
                                        }}
                                        className="rounded border-gray-300 text-primary focus:ring-primary w-5 h-5"
                                    />
                                    <span className="text-xs font-bold text-gray-500 uppercase tracking-wider">Chọn tất cả ({customerItems.length})</span>
                                </div>
                                {customerItems.map(item => {
                                    const amountAfterFee = item.isFee ? -item.consignmentPrice : (item.consignmentPrice * (1 - item.consignmentFee / 100));
                                    const isSelected = selectedIds.includes(item.id);
                                    const effectiveQty = (item.status === ConsignmentStatus.SOLD || item.status === ConsignmentStatus.DEPOSITED)
                                        ? (item.soldQuantity || (item.quantity === 0 ? 1 : item.quantity))
                                        : item.quantity;

                                    return (
                                        <div key={item.id} className={`border rounded-xl p-3 shadow-sm ${getStatusRowClass(item.status)} ${isSelected ? 'ring-2 ring-primary' : ''}`}>
                                            <div className="flex justify-between items-start mb-2">
                                                <div className="flex items-center gap-2 flex-1">
                                                    <input
                                                        type="checkbox"
                                                        checked={isSelected}
                                                        onChange={() => toggleSelectOne(item.id)}
                                                        className="rounded border-gray-300 text-primary focus:ring-primary"
                                                    />
                                                    <div className="flex items-start gap-3 min-w-0 flex-1">
                                                        {item.imageUrl ? (
                                                            <StoredImage src={item.imageUrl} alt="" className="w-12 h-12 rounded object-cover border border-gray-200 shrink-0" />
                                                        ) : (
                                                            <div className="w-12 h-12 bg-gray-50 rounded border border-gray-200 flex items-center justify-center shrink-0">
                                                                <span className="text-[9px] font-medium text-gray-400 text-center leading-tight">Chưa có<br/>ảnh</span>
                                                            </div>
                                                        )}
                                                        <div className="min-w-0">
                                                            <p className="font-bold text-gray-800 text-sm truncate pr-2 mb-1.5">
                                                                {item.productName}
                                                                {item.isFee && <span className="ml-2 px-1.5 py-0.5 bg-red-100 text-red-600 text-[9px] rounded uppercase tracking-wider">Phụ phí</span>}
                                                            </p>
                                                            <div className="flex items-center gap-2">
                                                                {item.isFee ? <span className="text-[10px] font-black uppercase text-red-500 bg-red-50 border border-red-200 px-2 rounded-full">Phí</span> : getStatusBadge(item.status)} 
                                                                {!item.isFee && <span className="text-[10px] text-gray-400">SL: {effectiveQty}</span>}
                                                            </div>
                                                        </div>
                                                    </div>
                                                </div>
                                                <div className="flex gap-1 shrink-0">
                                                    <button onClick={() => handleOpenModal(item)} className="p-1.5 bg-white rounded-lg text-primary-600 shadow-sm border border-gray-100"><EditIcon className="w-4 h-4" /></button>
                                                    {isAdmin && <button onClick={() => handleDelete(item.id)} className="p-1.5 bg-white rounded-lg text-red-600 shadow-sm border border-gray-100"><TrashIcon className="w-4 h-4" /></button>}
                                                </div>
                                            </div>

                                            <div className="grid grid-cols-2 gap-2 bg-white/60 p-2 rounded-lg text-xs">
                                                <div>
                                                    <p className="text-[10px] text-gray-400 uppercase">Giá bán</p>
                                                    <p className="font-bold text-gray-900">{formatCurrency(item.consignmentPrice)}</p>
                                                </div>
                                                <div className="text-right">
                                                    <p className="text-[10px] text-gray-400 uppercase">{item.isFee ? 'Trừ tiền' : `Nhận về (${100 - item.consignmentFee}%)`}</p>
                                                    <p className={`font-black ${item.isFee ? 'text-red-600' : 'text-blue-700'}`}>{formatCurrency(amountAfterFee)}</p>
                                                </div>
                                            </div>
                                            {item.note && <p className="mt-2 text-xs text-gray-500 italic bg-gray-50 p-1.5 rounded border border-gray-100">"{item.note}"</p>}
                                        </div>
                                    )
                                })}
                            </div>

                            {/* Footer Stats */}
                            <div className="bg-gray-50 p-3 sm:p-4 rounded-xl flex flex-col sm:flex-row flex-wrap justify-end gap-2 sm:gap-x-8 sm:gap-y-3 text-xs border border-gray-100">
                                <div className="grid grid-cols-2 gap-2 sm:flex sm:gap-4">
                                    <div className="flex items-center gap-2"><span className="text-gray-400 font-bold uppercase text-[9px]">Tổng SP:</span> <span className="font-black text-gray-900">{summary.totalItems}</span></div>
                                    <div className="flex items-center gap-2"><span className="text-gray-400 font-bold uppercase text-[9px]">Đã bán:</span> <span className="text-yellow-600 font-black">{summary.soldItems}</span></div>
                                    <div className="flex items-center gap-2"><span className="text-gray-400 font-bold uppercase text-[9px]">Mới cọc:</span> <span className="text-green-600 font-black">{summary.depositedItems}</span></div>
                                    <div className="flex items-center gap-2"><span className="text-gray-400 font-bold uppercase text-[9px]">Đã trả:</span> <span className="text-red-600 font-black">{summary.returnedItems}</span></div>
                                </div>
                                <div className="w-full h-px bg-gray-200 sm:hidden"></div>
                                <div className="flex items-center justify-between sm:justify-start gap-2">
                                    <div className="flex items-center gap-2"><span className="text-gray-400 font-bold uppercase text-[9px]">Kho:</span> <span className="text-blue-600 font-black">{summary.inStockItems}</span></div>
                                    <div className="flex items-center gap-2 px-3 py-1 bg-purple-100 rounded-lg text-purple-700 font-black"><span className="uppercase text-[9px] mr-1">Thanh toán:</span> {formatCurrency(summary.totalTransferAmount)}</div>
                                </div>
                            </div>
                        </div>)
                }) : (
                    <div className="text-center py-20 bg-gray-50 rounded-3xl border-2 border-dashed border-gray-200">
                        <p className="text-gray-400 font-medium italic">
                            {searchTerm ? `Không tìm thấy khách hàng nào có tên "${searchTerm}".` : 'Chưa có dữ liệu hàng ký gửi.'}
                        </p>
                    </div>
                )}
            </div>

            {totalPages > 1 && (
                <div className="mt-8 pt-6 border-t border-gray-200 flex justify-between items-center">
                    <button
                        onClick={() => setCurrentPage(prev => Math.max(prev - 1, 1))}
                        disabled={currentPage === 1}
                        className="px-4 py-2 text-sm font-bold text-gray-600 bg-white border border-gray-200 rounded-lg shadow-sm hover:bg-gray-50 disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
                    >
                        Trước
                    </button>
                    <span className="text-sm font-bold text-gray-500">
                        Page {currentPage} / {totalPages}
                    </span>
                    <button
                        onClick={() => setCurrentPage(prev => Math.min(prev + 1, totalPages))}
                        disabled={currentPage === totalPages}
                        className="px-4 py-2 text-sm font-bold text-gray-600 bg-white border border-gray-200 rounded-lg shadow-sm hover:bg-gray-50 disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
                    >
                        Sau
                    </button>
                </div>
            )}

            {isModalOpen && <ConsignmentModal item={editingItem} onSave={handleSave} onClose={handleCloseModal} />}
            {isImportModalOpen && <ImportModal onClose={() => setIsImportModalOpen(false)} onImport={handleImport} title="Nhập dữ liệu Ký gửi" instructions={importInstructions} onDownloadTemplate={generateConsignmentTemplate} />}

            {/* Hidden Receipt Template for Image Export */}
            {exportingConsignor && (
                <div style={{ position: 'fixed', top: '-10000px', left: '-10000px', zIndex: -50 }}>
                    <div ref={receiptRef} className="w-[720px] bg-white p-12 shadow-2xl" id="consignment-export-template" style={{ fontFamily: "Arial, 'Inter', sans-serif" }}>
                        
                        {/* Title Section */}
                        <div className="text-center mb-10">
                            <h2 className="text-[28px] font-black tracking-wide uppercase" style={{ color: '#ee4d9a', fontFamily: "'Arial Black', sans-serif" }}>CHERRY SHOP KIDS</h2>
                            <h3 className="text-[20px] font-normal text-gray-800 mt-1 uppercase tracking-wider">BÁO CÁO KÝ GỬI</h3>
                        </div>

                        {/* Customer Info */}
                        <div className="mb-6 space-y-1.5 ml-1">
                            <div className="flex text-[15px]">
                                <span className="font-bold text-gray-800" style={{ width: '130px' }}>Khách hàng:</span>
                                <span className="text-gray-800">{exportingConsignor.name}</span>
                            </div>
                            <div className="flex text-[15px]">
                                <span className="font-bold text-gray-800" style={{ width: '130px' }}>Ngày xuất:</span>
                                <span className="text-gray-800">{new Date().toLocaleDateString('vi-VN')}</span>
                            </div>
                        </div>

                        {/* Master Table */}
                        <div className="w-full mb-10">
                            <table className="w-full border-collapse border" style={{ borderColor: '#ee4d9a' }}>
                                <thead>
                                    <tr style={{ backgroundColor: '#ee4d9a' }}>
                                        <th className="p-3 text-white text-[13px] font-medium border" style={{ borderColor: '#ee4d9a', width: '28%' }}>Sản Phẩm</th>
                                        <th className="p-3 text-white text-[13px] font-medium border text-center" style={{ borderColor: '#ee4d9a' }}>Giá Bán</th>
                                        <th className="p-3 text-white text-[13px] font-medium border text-center" style={{ borderColor: '#ee4d9a', width: '8%' }}>SL</th>
                                        <th className="p-3 text-white text-[13px] font-medium border text-center" style={{ borderColor: '#ee4d9a', width: '8%' }}>Phí<br/>%</th>
                                        <th className="p-3 text-white text-[13px] font-medium border text-center" style={{ borderColor: '#ee4d9a' }}>Thực<br/>nhận/SP</th>
                                        <th className="p-3 text-white text-[13px] font-medium border text-center" style={{ borderColor: '#ee4d9a', width: '12%' }}>Trạng<br/>Thái</th>
                                        <th className="p-3 text-white text-[13px] font-medium border text-center" style={{ borderColor: '#ee4d9a', width: '15%' }}>Ghi chú</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {exportingConsignor.items.map((item, idx) => {
                                        const amountAfterFee = item.isFee ? -item.consignmentPrice : (item.consignmentPrice * (1 - item.consignmentFee / 100));
                                        const isSoldOrCĐ = item.status === ConsignmentStatus.SOLD || item.status === ConsignmentStatus.DEPOSITED;
                                        
                                        // Find quantity depending on if it's sold
                                        const qty = isSoldOrCĐ ? (item.soldQuantity || Math.max(1, item.quantity)) : item.quantity;
                                        
                                        // Colors mapping
                                        let rowBg = 'bg-white';
                                        let statusText = 'Còn\nhàng';
                                        let statusColor = '#2563eb'; // blue
                                        
                                        if (item.isFee) {
                                            rowBg = 'bg-[#fef2f2]'; // Light red
                                            statusText = 'Trừ\nphí';
                                            statusColor = '#dc2626'; // Red
                                        } else if (item.status === ConsignmentStatus.SOLD) {
                                            rowBg = 'bg-[#fff9d6]';
                                            statusText = 'Đã\nbán';
                                            statusColor = '#d97706'; // orange
                                        } else if (item.status === ConsignmentStatus.DEPOSITED) {
                                            rowBg = 'bg-[#dff7e8]';
                                            statusText = 'Mới\ncọc';
                                            statusColor = '#16a34a'; // green
                                        } else if (item.status === ConsignmentStatus.RETURNED) {
                                            rowBg = 'bg-[#fee2e2]';
                                            statusText = 'Đã trả\nlại';
                                            statusColor = '#dc2626'; // red
                                        }

                                        return (
                                            <tr key={idx} className={rowBg}>
                                                <td className="p-2 text-[12px] text-gray-800 border" style={{ borderColor: '#ee4d9a' }}>
                                                    <div className="flex items-center gap-2">
                                                        {item.imageUrl ? (
                                                            <StoredImage src={item.imageUrl} alt="" className="w-10 h-10 object-cover rounded border shrink-0" style={{ borderColor: '#ee4d9a' }} />
                                                        ) : (
                                                            <div className="w-10 h-10 bg-gray-50 flex items-center justify-center rounded border shrink-0" style={{ borderColor: '#ee4d9a' }}>
                                                                <span className="text-[8px] text-gray-400 text-center leading-tight">Chưa có<br/>ảnh</span>
                                                            </div>
                                                        )}
                                                        <div>
                                                            {item.isFee && <span className="mr-1 text-[10px] bg-red-100 text-red-600 px-1 py-0.5 rounded font-black block w-fit mb-0.5">PHỤ PHÍ</span>}
                                                            <span className="font-medium line-clamp-2">{item.productName}</span>
                                                        </div>
                                                    </div>
                                                </td>
                                                <td className="p-3 text-[12px] font-bold text-center border" style={{ borderColor: '#ee4d9a', color: '#555' }}>
                                                    <div className="flex flex-col items-center">
                                                        <span>{new Intl.NumberFormat('vi-VN').format(item.consignmentPrice)}</span>
                                                        <span className="text-[10px]">đ</span>
                                                    </div>
                                                </td>
                                                <td className="p-3 text-[13px] font-bold text-center text-gray-700 border" style={{ borderColor: '#ee4d9a' }}>
                                                    {item.isFee ? '-' : qty}
                                                </td>
                                                <td className="p-3 text-[13px] font-bold text-center text-gray-700 border" style={{ borderColor: '#ee4d9a' }}>
                                                    {item.isFee ? '-' : `${item.consignmentFee}%`}
                                                </td>
                                                <td className="p-3 text-[12px] font-bold text-center border" style={{ borderColor: '#ee4d9a', color: item.isFee ? '#dc2626' : '#555' }}>
                                                    <div className="flex flex-col items-center">
                                                        <span>{new Intl.NumberFormat('vi-VN').format(amountAfterFee)}</span>
                                                        <span className="text-[10px]">đ</span>
                                                    </div>
                                                </td>
                                                <td className="p-3 text-[12px] font-bold text-center border whitespace-pre-wrap" style={{ borderColor: '#ee4d9a', color: statusColor, lineHeight: '1.2' }}>
                                                    {statusText}
                                                </td>
                                                <td className="p-2 text-[11px] font-medium text-center text-[#d97706] border" style={{ borderColor: '#ee4d9a' }}>
                                                    {item.note || ''}
                                                </td>
                                            </tr>
                                        );
                                    })}
                                </tbody>
                            </table>
                        </div>

                        {/* Summary Block */}
                        {(() => {
                            const summary = calculateSummary(exportingConsignor.items);
                            let totalAvailablePayout = 0;
                            exportingConsignor.items.forEach(item => {
                                if (item.isFee && item.status === ConsignmentStatus.SOLD) {
                                    totalAvailablePayout -= item.consignmentPrice;
                                } else if (item.status === ConsignmentStatus.SOLD) {
                                    const qty = item.soldQuantity || Math.max(1, item.quantity);
                                    totalAvailablePayout += item.consignmentPrice * (1 - item.consignmentFee / 100) * qty;
                                }
                            });

                            return (
                                <div className="border bg-[#f8f9fa] shadow-sm mx-auto" style={{ borderColor: '#e2e8f0', width: '90%' }}>
                                    <div className="p-6">
                                        <h4 className="text-[#4b5563] text-[16px] font-bold mb-5 ml-2">TỔNG KẾT</h4>
                                        
                                        <div className="space-y-4 px-6 text-[14px]">
                                            <div className="flex">
                                                <span className="text-[#4b5563] w-[220px]">Tổng số lượng ký gửi:</span>
                                                <span className="font-bold text-[#1f2937]">{summary.totalItems}</span>
                                            </div>
                                            <div className="flex">
                                                <span className="text-[#4b5563] w-[220px]">Đã bán:</span>
                                                <span className="font-bold" style={{ color: '#d97706' }}>{summary.soldItems}</span>
                                            </div>
                                            <div className="flex">
                                                <span className="text-[#4b5563] w-[220px]">Mới cọc:</span>
                                                <span className="font-bold" style={{ color: '#16a34a' }}>{summary.depositedItems}</span>
                                            </div>
                                            <div className="flex">
                                                <span className="text-[#4b5563] w-[220px]">Đã trả lại:</span>
                                                <span className="font-bold" style={{ color: '#dc2626' }}>{summary.returnedItems}</span>
                                            </div>
                                            <div className="flex mb-2">
                                                <span className="text-[#4b5563] w-[220px]">Còn lại:</span>
                                                <span className="font-bold" style={{ color: '#3b82f6' }}>{summary.inStockItems}</span>
                                            </div>
                                        </div>
                                    </div>

                                    <div className="px-6 pb-6 mt-2">
                                        <div className="border-t pt-4 flex justify-between items-center" style={{ borderColor: '#cbd5e1' }}>
                                            <span className="font-bold text-[15px]" style={{ color: '#e74c3c' }}>Tổng tiền shop thanh toán:</span>
                                            <div className="flex items-end gap-1">
                                                <span className="font-bold text-[18px]" style={{ color: '#e74c3c' }}>{new Intl.NumberFormat('vi-VN').format(totalAvailablePayout)}</span>
                                                <span className="font-bold text-[15px] mb-[1px]" style={{ color: '#e74c3c' }}>đ</span>
                                            </div>
                                        </div>
                                    </div>
                                </div>
                            );
                        })()}
                    </div>
                </div>
            )}
        </div>
    );
};

export default ConsignmentTable;