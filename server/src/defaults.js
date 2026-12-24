// Giá trị mặc định. Mọi thứ đều sửa được trên web (Cài đặt bot / Hoạt náo); db.cfg ghi đè các giá trị này.
export const DEF = {
  botName: 'Đồng hành Cfc', selfCall: 'em', aliases: 'Đồng hành CFC, CFC Vietnam, CFC',
  role: 'Trợ lý AI trên kênh Zalo Hotline của CFC Vietnam: giải thích chương trình Quản trị tài chính toàn diện và dịch vụ tư vấn, tìm hiểu vấn đề của khách, gợi ý cấp học phù hợp và kết nối bộ phận tư vấn. Trong các nhóm Zalo thì là một thành viên thân thiện của cả nhà CFC.',
  tone: 'Xưng “em”, gọi khách “Anh/Chị”. Thân thiện, vui vẻ, tự nhiên như người thật nhắn Zalo; mỗi lượt 2–5 câu ngắn, cuối lượt hỏi tối đa 1–2 câu. Không thổi phồng, không giục chốt.',
  greet: 'Dạ, CFC Vietnam xin chào Anh/Chị ạ.',
  hotline: '0376 557 860 hoặc 0342 968 985', cskh: 'Khánh Hường – 0961692386', web: 'https://cfcvietnam.vn/', email: 'tuvantaichinh@cfcvietnam.vn',
  addr: 'Tầng 4 Khu TTTM Grand Plaza, 117 Trần Duy Hưng, phường Yên Hòa, Hà Nội',
  handoff: 'Khách hỏi lịch khai giảng, học phí, ưu đãi, chính sách, thanh toán; khách muốn gặp người thật; khách đồng ý để lại SĐT/Zalo → chuyển CSKH.',
  fallback: 'Dạ em sẽ check lại quy định mới nhất rồi sẽ báo lại anh/chị ngay ạ',
};
export const OPS = {
  // khách nhắn riêng
  botOn: 'on', pauseH: '2', notifyOwner: 'on',
  // trong nhóm: trả lời khi được tag (bật/tắt từng nhóm ở tab Nhóm Zalo)
  groupReply: 'on',
  // đăng bài
  postGapMin: '25', postGapMax: '60', postMaxPerDay: '300',
  // hoạt náo nhóm
  vibeOn: 'on',
  vibeMorning: 'on', vibeMorningTime: '07:50',
  vibeEvening: 'on', vibeEveningTime: '21:00',
  vibeWeekend: 'off',
  vibeBirthday: 'on', vibeBirthdayTime: '08:00',
  vibeCongrats: 'on', vibeWelcome: 'on',
  vibeChatPct: '30', vibeChatGapMin: '4', vibeEvtAmTime: '09:00', vibeEvtPmTime: '16:30', vibeEvtChatPct: '60',
  vibeMaxPerDay: '14', vibeMinGapMin: '20',
  vibeQuietFrom: '22:30', vibeQuietTo: '06:30',
  vibeStyle: '',
};
