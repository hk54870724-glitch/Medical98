import {Router} from 'express';import multer from 'multer';import {requireRoles} from '../middleware/auth.js';import * as c from '../controllers/admin.controller.js';
const router=Router();const upload=multer({storage:multer.memoryStorage(),limits:{fileSize:5*1024*1024}});router.use(requireRoles('ADMIN'));
router.get('/reimbursement-years',c.years);router.post('/reimbursement-years/initialize',c.initializeYear);router.put('/reimbursement-years/:id',c.updateYear);router.delete('/reimbursement-years/:id',c.deleteYear);router.post('/reimbursement-years/:id/activate',c.activateYear);router.post('/reimbursement-years/:id/close',c.closeYear);
router.get('/reimbursement-categories',c.categories);router.post('/reimbursement-categories',c.createCategory);router.put('/reimbursement-categories/:id',c.updateCategory);router.delete('/reimbursement-categories/:id',c.deleteCategory);
router.post('/reimbursement-types',c.createType);router.put('/reimbursement-types/:id',c.updateType);router.delete('/reimbursement-types/:id',c.deleteType);
// 统一账号（账号+员工信息+子女）
router.get('/accounts',c.accounts);router.post('/accounts',c.createAccount);router.post('/accounts/import',upload.single('file'),c.importAccounts);router.get('/accounts/:id',c.account);router.put('/accounts/:id',c.updateAccount);router.post('/accounts/:id/reset-password',c.resetAccountPassword);router.post('/accounts/:id/enable',c.enableAccount);router.post('/accounts/:id/disable',c.disableAccount);
router.get('/accounts/:employeeId/children',c.children);router.post('/accounts/:employeeId/children',c.createChild);router.put('/children/:id',c.updateChild);router.delete('/children/:id',c.deleteChild);router.post('/children/:id/enable',c.enableChild);
// 兼容旧路径：CSV 导入员工（实际会同时补齐统一账号）
router.post('/employees/import',upload.single('file'),c.importAccounts);
router.get('/system-parameters',c.parameters);router.put('/system-parameters',c.updateParameters);router.get('/master-data/export',c.exportMasterData);export default router;
