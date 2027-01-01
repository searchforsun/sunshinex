import { openStore, todayLocalDate } from './store.mjs';

function argValue(flag) {
  const i = process.argv.indexOf(flag);
  return i >= 0 && process.argv[i + 1] !== undefined ? process.argv[i + 1] : undefined;
}

function dateOffset(days) {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return todayLocalDate(d);
}

const dbPath = argValue('--db');
const store = openStore(dbPath);

try {
  const existing = store.listExpenses({ limit: 1 }).total;
  if (existing > 0) {
    console.log(`expense-ledger already has ${existing} record(s); no sample data added.`);
    process.exit(0);
  }

  const sample = [
    {
      title: '上海客户现场差旅费',
      amount: '1860.50',
      category: 'travel',
      submitter: '张伟',
      department: '销售部',
      expenseDate: dateOffset(-2),
      note: '高铁票与两晚住宿，拜访华东区重点客户',
      submit: true,
      decision: { approve: true, comment: '票据齐全，符合差旅标准' },
    },
    {
      title: '团队季度团建餐费',
      amount: '1280.00',
      category: 'meals',
      submitter: '李娜',
      department: '产品部',
      expenseDate: dateOffset(-5),
      note: '产品部 Q4 团建聚餐',
      submit: true,
      decision: { approve: true, comment: '人均标准内' },
    },
    {
      title: '云服务器年度续费',
      amount: '8999.00',
      category: 'software',
      submitter: '王强',
      department: '研发部',
      expenseDate: dateOffset(-9),
      note: '生产环境与测试环境年度实例续费',
      submit: true,
      decision: { approve: true, comment: '年度预算内，合同已归档' },
    },
    {
      title: '办公人体工学椅',
      amount: '1499.00',
      category: 'office',
      submitter: '赵敏',
      department: '行政部',
      expenseDate: dateOffset(-4),
      note: '新入职员工工位配置',
      submit: true,
      decision: { approve: false, reason: '未在季度采购计划内，请补充三家比价说明后重新提交' },
    },
    {
      title: 'AI 编程工具订阅',
      amount: '320.00',
      category: 'software',
      submitter: '陈晨',
      department: '研发部',
      expenseDate: dateOffset(-1),
      note: '研发团队月度开发工具席位',
      submit: true,
    },
    {
      title: '客户拜访礼品',
      amount: '680.00',
      category: 'marketing',
      submitter: '刘洋',
      department: '销售部',
      expenseDate: dateOffset(-3),
      note: '待补充发票后提交',
      submit: false,
    },
    {
      title: '线上架构培训课程',
      amount: '2400.00',
      category: 'training',
      submitter: '孙悦',
      department: '研发部',
      expenseDate: dateOffset(-6),
      note: '分布式系统设计课程，3 人参加',
      submit: true,
      decision: { approve: true, comment: '培训计划内' },
    },
    {
      title: '打印耗材与文件夹',
      amount: '236.80',
      category: 'office',
      submitter: '赵敏',
      department: '行政部',
      expenseDate: dateOffset(-8),
      note: '月度办公耗材补货',
      submit: true,
    },
  ];

  for (const item of sample) {
    const created = store.createExpense({
      title: item.title,
      amount: item.amount,
      category: item.category,
      submitter: item.submitter,
      department: item.department,
      expenseDate: item.expenseDate,
      note: item.note,
      submit: item.submit,
    }).expense;
    if (item.decision !== undefined) {
      if (item.decision.approve) {
        store.approveExpense({ id: created.id, approver: '周岚', comment: item.decision.comment });
      } else {
        store.rejectExpense({ id: created.id, approver: '周岚', reason: item.decision.reason });
      }
    }
  }

  const summary = store.summary();
  console.log(`Seeded expense-ledger at ${store.dbPath}`);
  console.log(`Records: ${summary.counts.total} | pending: ${summary.pending.count} (CNY ${summary.pending.amount})`);
} finally {
  store.close();
}
