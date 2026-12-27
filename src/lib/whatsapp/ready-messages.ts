import type { MessageTemplate } from '@/types';

/** How the customer reads it. Hinglish is Hindi in Latin letters; Meta takes it as English. */
export const WRITINGS = ['hinglish', 'english', 'hindi'] as const;
export type Writing = (typeof WRITINGS)[number];

export const READY_MESSAGES = ['followUp', 'meeting', 'document', 'festival', 'welcome', 'payment'] as const;
export type ReadyMessage = (typeof READY_MESSAGES)[number];

/** Messages for customers, so they do not follow the language of the screen. */
export const READY: Record<
  ReadyMessage,
  { category: MessageTemplate['category']; name: string; body: Record<Writing, string>; blanks: Record<string, 'name' | 'date' | 'other'> }
> = {
  followUp: {
    category: 'Marketing',
    name: 'follow_up',
    blanks: { 1: 'name' },
    body: {
      hinglish: 'Hi {{1}}, aapne humse pehle baat ki thi. Kya aap ab aage badhna chahenge? Bas yahin reply kar dijiye, hum madad karenge.',
      english: 'Hi {{1}}, you spoke to us earlier. Would you like to go ahead now? Just reply here and we will help you.',
      hindi: 'नमस्ते {{1}}, आपने हमसे पहले बात की थी। क्या आप अब आगे बढ़ना चाहेंगे? बस यहीं जवाब दीजिए, हम मदद करेंगे।',
    },
  },
  meeting: {
    category: 'Utility',
    name: 'meeting_reminder',
    blanks: { 1: 'name', 2: 'date' },
    body: {
      hinglish: 'Hi {{1}}, yaad dila dein ki aapki meeting {{2}} ko hai. Time badalna ho to yahin reply kar dijiye.',
      english: 'Hi {{1}}, a reminder that your meeting is on {{2}}. If you need another time, just reply here.',
      hindi: 'नमस्ते {{1}}, याद दिला दें कि आपकी मीटिंग {{2}} को है। समय बदलना हो तो यहीं जवाब दीजिए।',
    },
  },
  document: {
    category: 'Utility',
    name: 'document_pending',
    blanks: { 1: 'name', 2: 'other' },
    body: {
      hinglish: 'Hi {{1}}, aapke application ke liye {{2}} abhi baaki hai. Usse yahin bhej dijiye, taaki kaam aage badh sake.',
      english: 'Hi {{1}}, we still need your {{2}} for your application. Please send it here so we can continue.',
      hindi: 'नमस्ते {{1}}, आपके आवेदन के लिए {{2}} अभी बाकी है। उसे यहीं भेज दीजिए, ताकि काम आगे बढ़ सके।',
    },
  },
  festival: {
    category: 'Marketing',
    name: 'festival_wishes',
    blanks: { 1: 'name', 2: 'other' },
    body: {
      hinglish: 'Hi {{1}}, {{2}} ki dher saari shubhkamnayein! 🎉 Is mauke par humare paas aapke liye ek khaas offer hai. Jaanne ke liye reply kijiye.',
      english: 'Hi {{1}}, wishing you a very happy {{2}}! 🎉 We have a special offer for you this season. Reply here to know more.',
      hindi: 'नमस्ते {{1}}, {{2}} की ढेर सारी शुभकामनाएं! 🎉 इस मौके पर हमारे पास आपके लिए एक खास ऑफर है। जानने के लिए जवाब दीजिए।',
    },
  },
  welcome: {
    category: 'Marketing',
    name: 'welcome',
    blanks: { 1: 'name' },
    body: {
      hinglish: 'Hi {{1}}, humse judne ke liye shukriya! Koi bhi sawaal ho to yahin puchh lijiye, humari team jaldi jawab degi.',
      english: 'Hi {{1}}, thank you for joining us! Ask us anything right here and our team will answer soon.',
      hindi: 'नमस्ते {{1}}, हमसे जुड़ने के लिए शुक्रिया! कोई भी सवाल हो तो यहीं पूछ लीजिए, हमारी टीम जल्दी जवाब देगी।',
    },
  },
  payment: {
    category: 'Utility',
    name: 'payment_reminder',
    blanks: { 1: 'name', 2: 'other', 3: 'date' },
    body: {
      hinglish: 'Hi {{1}}, aapki {{2}} ki payment {{3}} tak karni hai. Agar aap kar chuke hain, to is message ko ignore kar dijiye.',
      english: 'Hi {{1}}, your payment of {{2}} is due by {{3}}. If you have already paid, please ignore this message.',
      hindi: 'नमस्ते {{1}}, आपकी {{2}} की पेमेंट {{3}} तक करनी है। अगर आप कर चुके हैं, तो इस मैसेज को अनदेखा कर दीजिए।',
    },
  },
};
