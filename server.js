import express from 'express';
import bodyParser from 'body-parser';
import cors from 'cors';
import { GoogleSpreadsheet } from 'google-spreadsheet';
import { JWT } from 'google-auth-library';
import credentials from './trans-crawler-406011-6c07f54bd59e.json' assert { type: 'json' };

const app = express();
app.use(cors({ origin: '*' }));
app.use(bodyParser.json({ limit: '10mb' }));

// خيارات الحفظ
const SAVE_OPTIONS = {
  METHOD: 'BATCH',
  BATCH_SIZE: 100,
  USE_CACHE: true
};

// ============================================
// 1. دوال حفظ غياب الطلاب
// ============================================
async function saveAbsencesBatchMethod(sheetId, department, absencesData) {
  console.time('⏱️ الحفظ الجماعي');
  
  const auth = new JWT({
    email: credentials.client_email,
    key: credentials.private_key.replace(/\\n/g, '\n'),
    scopes: ['https://www.googleapis.com/auth/spreadsheets'],
  });

  const doc = new GoogleSpreadsheet(sheetId, auth);
  await doc.loadInfo();
  
  const sheet = doc.sheetsByTitle[department];
  if (!sheet) throw new Error(`لا توجد ورقة باسم "${department}"`);

  // تحميل جميع الصفوف
  const rows = await sheet.getRows();
  
  // تجميع التحديثات
  const updates = [];
  const studentIndexMap = new Map();
  
  // إنشاء فهرس للطلاب
  rows.forEach((row, idx) => {
    const id = row.get('رقم التسجيل');
    if (id) studentIndexMap.set(id.toString(), idx);
  });

  // العثور على عمود الغياب
  const absenceColIndex = sheet.headerValues.indexOf('الغياب');
  if (absenceColIndex === -1) {
    throw new Error('عمود "الغياب" غير موجود');
  }

  // تحميل الخلايا المطلوبة
  await sheet.loadCells({
    startRowIndex: 1,
    endRowIndex: rows.length + 1,
    startColumnIndex: absenceColIndex,
    endColumnIndex: absenceColIndex + 1
  });

  // معالجة كل طالب
  absencesData.forEach(absence => {
    const { studentId, isAbsent, date, module } = absence;
    const rowIndex = studentIndexMap.get(studentId.toString());
    
    if (rowIndex === undefined) return;

    const cell = sheet.getCell(rowIndex + 1, absenceColIndex);
    let absencesJson;
    
    try {
      absencesJson = JSON.parse(cell.value || '{"absences":[]}');
    } catch {
      absencesJson = { absences: [] };
    }

    const existingIndex = absencesJson.absences.findIndex(a => 
      a.date === date && a.module === module
    );

    const needsUpdate = isAbsent 
      ? existingIndex === -1
      : existingIndex !== -1;

    if (needsUpdate) {
      if (isAbsent) {
        absencesJson.absences.push({
          date,
          module,
          recordedAt: new Date().toISOString()
        });
      } else {
        absencesJson.absences.splice(existingIndex, 1);
      }
      
      cell.value = JSON.stringify(absencesJson);
    }
    // ⭐⭐⭐ منطق المشاركة المختصر ⭐⭐⭐
    let participationData;
    try {
        participationData = JSON.parse(cellParticipation.value || '{}');
    } catch {
        participationData = {};
    }
    
    // تخزين مختصر: المادة → النقطة
    if (participation > 0) {
        participationData[module] = participation;
    } else {
        // إذا النقطة = 0، احذف المادة
        delete participationData[module];
    }
    
    cellParticipation.value = JSON.stringify(participationData);
});
  

  // حفظ جميع التغييرات مرة واحدة
  await sheet.saveUpdatedCells();
  
  console.timeEnd('⏱️ الحفظ الجماعي');
  
  return { 
    success: true, 
    processed: absencesData.length 
  };
}

async function saveAbsencesRowByRow(sheetId, department, absencesData) {
  console.time('⏱️ الحفظ صفاً بصف');
  
  const auth = new JWT({
    email: credentials.client_email,
    key: credentials.private_key.replace(/\\n/g, '\n'),
    scopes: ['https://www.googleapis.com/auth/spreadsheets'],
  });

  const doc = new GoogleSpreadsheet(sheetId, auth);
  await doc.loadInfo();
  
  const sheet = doc.sheetsByTitle[department];
  if (!sheet) throw new Error(`لا توجد ورقة باسم "${department}"`);

  const rows = await sheet.getRows();
  const studentRowMap = new Map();
  
  rows.forEach(row => {
    const id = row.get('رقم التسجيل');
    if (id) studentRowMap.set(id.toString(), row);
  });

  let updatedCount = 0;
  
  // تحديث كل صف على حدة
  for (const absence of absencesData) {
    const { studentId, isAbsent, date, module } = absence;
    const row = studentRowMap.get(studentId.toString());
    
    if (!row) continue;

    try {
      let absencesJson;
      const currentValue = row.get('الغياب');
      
      try {
        absencesJson = JSON.parse(currentValue || '{"absences":[]}');
      } catch {
        absencesJson = { absences: [] };
      }

      const existingIndex = absencesJson.absences.findIndex(a => 
        a.date === date && a.module === module
      );

      if (isAbsent && existingIndex === -1) {
        absencesJson.absences.push({
          date,
          module,
          recordedAt: new Date().toISOString()
        });
        updatedCount++;
      } else if (!isAbsent && existingIndex !== -1) {
        absencesJson.absences.splice(existingIndex, 1);
        updatedCount++;
      } else {
        continue;
      }

      row.set('الغياب', JSON.stringify(absencesJson));
      await row.save();
      
    } catch (error) {
      console.log(`⚠️ خطأ في تحديث الطالب ${studentId}:`, error.message);
    }
  }
  
  console.timeEnd('⏱️ الحفظ صفاً بصف');
  
  return { 
    success: true, 
    updated: updatedCount,
    total: absencesData.length 
  };
}

// ============================================
// 2. دالة حفظ حضور الأستاذ (مصححة)
// ============================================
async function updateProfessorAttendance(sheetId, department, professorName) {
    try {
        console.time('⏱️ وقت تحديث حضور الأستاذ');
        
        // 1. المصادقة
        const privateKey = credentials.private_key.replace(/\\n/g, '\n');
        const auth = new JWT({
            email: credentials.client_email,
            key: privateKey,
            scopes: ['https://www.googleapis.com/auth/spreadsheets'],
        });

        // 2. فتح الجدول
        const doc = new GoogleSpreadsheet(sheetId, auth);
        await doc.loadInfo();
        
        // 3. البحث عن ورقة الأساتذة (profs)
        const sheet = doc.sheetsByTitle['profs'];
        if (!sheet) {
            throw new Error('❌ لا توجد ورقة باسم "profs"');
        }

        // 4. تحميل جميع الصفوف
        const rows = await sheet.getRows();
        
        // 5. البحث عن الأستاذ
        const professorRow = rows.find(row => {
            const name = row.get('name');
            return name && name.trim() === professorName.trim();
        });

        if (!professorRow) {
            throw new Error(`❌ لم يتم العثور على الأستاذ: ${professorName}`);
        }

        // 6. قراءة بيانات الحضور الحالية
        const currentAttendance = professorRow.get('الحضور') || '';
        console.log(`📝 الحضور الحالي: "${currentAttendance}"`);
        
        // 7. تنسيق الوقت الحالي
        const now = new Date();
        const formattedTime = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')} ${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}:${String(now.getSeconds()).padStart(2, '0')}`;
        
        // 8. التحقق من عدم تسجيل الحضور اليوم
        const today = formattedTime.split(' ')[0]; // YYYY-MM-DD
        const timesArray = currentAttendance.split(',').map(t => t.trim()).filter(t => t !== '');
        const existingTodayAttendance = timesArray.some(time => time.startsWith(today));
        
        if (existingTodayAttendance) {
            console.log(`⚠️ الأستاذ ${professorName} سجل حضوراً مسبقاً اليوم`);
            return {
                status: 'already_recorded',
                professor: professorName,
                message: 'لقد سجلت حضورك مسبقاً اليوم'
            };
        }

        // 9. تحديث بيانات الحضور
        let newAttendance;
        if (currentAttendance.trim()) {
            newAttendance = currentAttendance.trim() + ', ' + formattedTime;
        } else {
            newAttendance = formattedTime;
        }
        
        // 10. حفظ التغييرات
        professorRow.set('الحضور', newAttendance);
        await professorRow.save();
        
        console.log(`✅ تم تحديث حضور الأستاذ ${professorName}`);
        console.log(`⏰ الوقت المضاف: ${formattedTime}`);
        
        console.timeEnd('⏱️ وقت تحديث حضور الأستاذ');
        
        return {
            status: 'success',
            professor: professorName,
            attendanceTime: formattedTime,
            totalAttendances: newAttendance.split(',').length
        };

    } catch (error) {
        console.error('❌ خطأ في updateProfessorAttendance:', error);
        throw error;
    }
}

// ============================================
// 3. نقاط النهاية API
// ============================================

// أ) نقطة حفظ غياب الطلاب
app.post('/saveAbsences', async (req, res) => {
  try {
    const { sheetId, department, absencesData, method = SAVE_OPTIONS.METHOD } = req.body;
    
    if (!sheetId || !department || !absencesData) {
      return res.status(400).json({
        status: 'error',
        message: 'بيانات ناقصة: sheetId, department, absencesData مطلوبة'
      });
    }

    console.log(`📤 استقبال طلب حفظ: ${absencesData.length} طالب - الطريقة: ${method}`);
    
    let result;
    
    switch (method.toUpperCase()) {
      case 'BATCH':
        result = await saveAbsencesBatchMethod(sheetId, department, absencesData);
        break;
        
      case 'ROW_BY_ROW':
        result = await saveAbsencesRowByRow(sheetId, department, absencesData);
        break;
        
      default:
        result = await saveAbsencesBatchMethod(sheetId, department, absencesData);
    }

    res.json({
      status: 'success',
      ...result,
      timestamp: new Date().toISOString()
    });

  } catch (error) {
    console.error('❌ خطأ في saveAbsences:', error);
    res.status(500).json({
      status: 'error',
      message: error.message,
      timestamp: new Date().toISOString()
    });
  }
});

// ب) نقطة حفظ حضور الأستاذ
app.post('/saveProfessorAttendance', async (req, res) => {
    console.log('\n👨‍🏫 ===== طلب حفظ حضور أستاذ =====');
    console.log('⏰ الوقت:', new Date().toLocaleString());
    
    try {
        const { sheetId, department, professorName } = req.body;
        
        // التحقق من البيانات
        if (!sheetId) {
            return res.status(400).json({
                status: 'error',
                message: 'معرف الجدول (sheetId) مطلوب'
            });
        }
        
        if (!professorName) {
            return res.status(400).json({
                status: 'error',
                message: 'اسم الأستاذ (professorName) مطلوب'
            });
        }

        console.log(`📊 البيانات:`);
        console.log(`   - sheetId: ${sheetId}`);
        console.log(`   - professorName: ${professorName}`);
        console.log(`   - department: ${department || 'غير محدد'}`);

        const result = await updateProfessorAttendance(sheetId, department, professorName);
        
        res.json(result);

    } catch (error) {
        console.error('❌ خطأ في saveProfessorAttendance:', error);
        res.status(500).json({
            status: 'error',
            message: error.message || 'حدث خطأ في تسجيل الحضور'
        });
    }
});

// ج) نقطة قراءة حضور الأستاذ
app.get('/getProfessorAttendance/:sheetId/:professorName', async (req, res) => {
    try {
        const { sheetId, professorName } = req.params;
        
        console.log(`📖 قراءة حضور الأستاذ: ${professorName}`);
        
        const privateKey = credentials.private_key.replace(/\\n/g, '\n');
        const auth = new JWT({
            email: credentials.client_email,
            key: privateKey,
            scopes: ['https://www.googleapis.com/auth/spreadsheets'],
        });

        const doc = new GoogleSpreadsheet(sheetId, auth);
        await doc.loadInfo();
        
        const sheet = doc.sheetsByTitle['profs'];
        if (!sheet) {
            return res.status(404).json({ 
                status: 'error', 
                message: 'لا توجد ورقة باسم profs' 
            });
        }

        const rows = await sheet.getRows();
        const professorRow = rows.find(row => {
            const name = row.get('name');
            return name && name.trim() === professorName.trim();
        });

        if (!professorRow) {
            return res.status(404).json({ 
                status: 'error', 
                message: `لم يتم العثور على الأستاذ: ${professorName}` 
            });
        }

        const attendanceData = professorRow.get('الحضور') || '';
        const timesArray = attendanceData.split(',').map(t => t.trim()).filter(t => t !== '');

        res.json({
            status: 'success',
            professor: professorName,
            attendances: timesArray,
            total: timesArray.length,
            lastAttendance: timesArray[timesArray.length - 1] || null,
            timestamp: new Date().toISOString()
        });

    } catch (error) {
        console.error('❌ خطأ في قراءة الحضور:', error);
        res.status(500).json({ 
            status: 'error', 
            message: error.message 
        });
    }
});

// د) نقطة اختبار الأداء
app.post('/testPerformance', async (req, res) => {
  try {
    const { sheetId, department, sampleSize = 50 } = req.body;
    
    if (!sheetId || !department) {
      return res.status(400).json({
        status: 'error',
        message: 'sheetId و department مطلوبان'
      });
    }

    // إنشاء بيانات اختبار
    const testData = Array.from({ length: sampleSize }, (_, i) => ({
      studentId: `TEST${1000 + i}`,
      isAbsent: Math.random() > 0.5,
      date: '2024-01-15',
      module: 'رياضيات'
    }));

    console.log(`🧪 اختبار أداء ${sampleSize} طالب...`);
    
    const results = {};
    
    // اختبار الطريقة الجماعية
    console.time('⏱️ الطريقة الجماعية');
    try {
      const batchResult = await saveAbsencesBatchMethod(sheetId, department, testData);
      results.batch = { 
        time: Date.now(), 
        ...batchResult 
      };
    } catch (e) {
      results.batch = { error: e.message };
    }
    console.timeEnd('⏱️ الطريقة الجماعية');

    // اختبار الطريقة التقليدية
    console.time('⏱️ الطريقة التقليدية');
    try {
      const rowResult = await saveAbsencesRowByRow(sheetId, department, testData);
      results.rowByRow = { 
        time: Date.now(), 
        ...rowResult 
      };
    } catch (e) {
      results.rowByRow = { error: e.message };
    }
    console.timeEnd('⏱️ الطريقة التقليدية');

    res.json({
      status: 'success',
      sampleSize,
      results,
      recommendation: results.batch.time < results.rowByRow.time 
        ? 'استخدم الطريقة الجماعية (BATCH)' 
        : 'استخدم الطريقة التقليدية (ROW_BY_ROW)',
      timestamp: new Date().toISOString()
    });
    
  } catch (error) {
    res.status(500).json({
      status: 'error',
      message: error.message
    });
  }
});

// هـ) نقطة الصحة
app.get('/health', (req, res) => {
  res.json({ 
    status: 'ok', 
    message: 'الخادم يعمل',
    timestamp: new Date().toISOString(),
    endpoints: [
      'POST /saveAbsences',
      'POST /saveProfessorAttendance',
      'GET /getProfessorAttendance/:sheetId/:professorName',
      'POST /testPerformance',
      'GET /health'
    ]
  });
});

// و) الصفحة الرئيسية
app.get('/', (req, res) => {
  res.send(`
    <!DOCTYPE html>
    <html dir="rtl">
    <head>
      <meta charset="UTF-8">
      <meta name="viewport" content="width=device-width, initial-scale=1.0">
      <title>نظام الحضور والغياب</title>
      <style>
        body { font-family: Arial; padding: 40px; text-align: center; }
        h1 { color: #333; }
        .endpoint { background: #f5f5f5; padding: 15px; margin: 10px; border-radius: 5px; }
      </style>
    </head>
    <body>
      <h1>✅ خادم نظام الحضور والغياب يعمل</h1>
      <p>الإصدار: 1.0 | المنفذ: ${PORT}</p>
      <div>
        <div class="endpoint"><strong>POST /saveAbsences</strong> - حفظ غياب الطلاب</div>
        <div class="endpoint"><strong>POST /saveProfessorAttendance</strong> - حضور الأستاذ</div>
        <div class="endpoint"><strong>GET /health</strong> - فحص الصحة</div>
      </div>
    </body>
    </html>
  `);
});

// ============================================
// 4. تشغيل الخادم
// ============================================
const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
  console.log(`
🚀 ===== خادم نظام الحضور والغياب =====
✅ يعمل على: http://localhost:${PORT}
⏰ الوقت: ${new Date().toLocaleString('ar-SA')}

📌 نقاط النهاية المتاحة:
  1. GET  /                         - الصفحة الرئيسية
  2. GET  /health                   - فحص الصحة
  3. POST /saveAbsences             - حفظ غياب الطلاب
  4. POST /saveProfessorAttendance  - حفظ حضور الأستاذ
  5. GET  /getProfessorAttendance/:sheetId/:professorName - قراءة الحضور
  6. POST /testPerformance          - اختبار الأداء

👨‍🏫 جاهز للاستخدام...
  `);
});