/** First start: language, administrator, company, sample data or an empty start. */
import type { Form, FormValues } from '@webedi/core';
import { ArrowLeft, ArrowRight, Boxes, Check, FileBox } from 'lucide-react';
import { useState } from 'react';
import { api, queryClient, useAction, useForms } from '../api.ts';
import { SchemaForm } from '../forms/SchemaForm.tsx';
import type { Errors } from '../forms/SchemaForm.tsx';
import { getLang, t } from '../i18n.ts';
import type { AppState } from '../types.ts';
import { Button, Notice, Spinner, TextInput } from '../ui/kit.tsx';
import { LegalFooter } from '../ui/legal.tsx';
import { toast } from '../ui/toast.tsx';
import { LanguageRow } from './Login.tsx';

const kept: { step: number; user: FormValues; company: FormValues; demo: boolean; code: string } = { step: 0, user: {}, company: { country: 'TR' }, demo: true, code: '' };

export function Setup({ hosted }: { hosted: boolean }) {
  const forms = useForms(); const [, draw] = useState(0); const [errors, setErrors] = useState<Errors>();
  const set = (v: Partial<typeof kept>): void => { Object.assign(kept, v); draw((n) => n + 1); };
  const finish = useAction(() => api.post<AppState>('/api/setup', { user: { login: String(kept.user.login ?? ''), name: String(kept.user.name ?? ''), password: String(kept.user.password ?? ''), lang: getLang() }, company: kept.company, demo: kept.demo, ...(hosted ? { setupCode: kept.code } : {}) }), {
    then: (s) => { queryClient.setQueryData(['/api/state'], s); if (s.demoFailed) toast(t('Kurulum bitti ama demo verisi yüklenemedi.|The setup is done, but the sample data could not be loaded.|Die Einrichtung ist fertig, die Demodaten konnten aber nicht geladen werden.'), 'error'); },
  });
  if (!forms) return <Spinner />;
  const userForm: Form = { ...forms.user!, fields: forms.user!.fields.map((f) => (f.name === 'password' ? { ...f, required: true, help: { tr: 'En az 10 karakter.', en: 'At least 10 characters.', de: 'Mindestens 10 Zeichen.' } } : f)) };
  const { step } = kept;
  const titles = ['Yönetici hesabı|Administrator account|Administratorkonto', 'Firmanız|Your company|Ihre Firma', 'Nasıl başlayalım?|How do you want to start?|Wie möchten Sie beginnen?'];
  const required = (): boolean => {
    const missing = { tr: 'Bu alan gerekli.', en: 'This field is required.', de: 'Dieses Feld ist erforderlich.' }; const e: NonNullable<Errors> = {};
    if (step === 0) {
      for (const k of ['name', 'login', 'password']) if (!kept.user[k]) e[k] = missing;
      if (hosted && !kept.code.trim()) e.setupCode = missing;
      if (kept.user.password && String(kept.user.password).length < 10) e.password = { tr: 'En az 10 karakter.', en: 'At least 10 characters.', de: 'Mindestens 10 Zeichen.' };
    }
    if (step === 1) {
      if (!kept.company.name) e.name = missing;
      if (kept.company.duns && !/^\d{9}$/.test(String(kept.company.duns))) e.duns = { tr: '9 rakam olmalı.', en: 'It has 9 digits.', de: 'Sie hat 9 Ziffern.' };
    }
    setErrors(e); return Object.keys(e).length === 0;
  };
  const next = (): void => { if (!required()) return; if (step < 2) set({ step: step + 1 }); else finish.mutate(undefined, { onError: (e) => { const code = e.fields?.setupCode; if (code) { setErrors({ setupCode: code }); set({ step: 0 }); } } }); };
  return (
    <div className="mx-auto flex min-h-dvh max-w-2xl flex-col justify-center gap-5 p-4 py-8">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3"><img src={`${import.meta.env.BASE_URL}icon.svg`} alt="" className="size-10" /><div><h1 className="text-[1.5rem] leading-tight font-semibold">WebEDI Suite</h1><p className="text-muted">{t('Kurulum üç adım sürer.|The setup takes three steps.|Die Einrichtung dauert drei Schritte.')}</p></div></div>
        <LanguageRow />
      </div>
      <ol className="flex gap-2">{titles.map((x, i) => <li key={x} aria-current={i === step ? 'step' : undefined} className={`flex-1 border-t-3 pt-1.5 text-[0.95rem] ${i <= step ? 'border-brand font-medium' : 'border-line-strong text-muted'}`}>{t(x)}</li>)}</ol>
      <form className="rounded-xl border border-line bg-surface p-5 shadow-card sm:p-6" onSubmit={(e) => { e.preventDefault(); next(); }}>
        <h2 className="mb-1 text-[1.25rem] font-semibold">{t(titles[step]!)}</h2>
        {step === 0 && <><p className="mb-4 text-muted">{t('Hazır bir parola yoktur. Bu hesap her şeyi yönetir, başka kullanıcıları sonra ekleyebilirsiniz.|There is no preset password. This account manages everything, you can add other users later.|Es gibt kein voreingestelltes Passwort. Dieses Konto verwaltet alles, weitere Benutzer können später folgen.')}</p>
          <SchemaForm plain form={userForm} hide={['role', 'lang', 'active']} values={kept.user} errors={errors} onChange={(user) => set({ user })} />
          {hosted && <label className="mt-4 block border-t border-line pt-4"><span className="mb-1 block font-medium">{t('Kurulum kodu|Setup code|Einrichtungscode')}<span className="text-err"> *</span></span><TextInput code autoComplete="one-time-code" value={kept.code} aria-invalid={Boolean(errors?.setupCode)} onChange={(e) => set({ code: e.target.value })} />
            {errors?.setupCode && <span className="mt-1 block font-medium text-err">{t(errors.setupCode)}</span>}
            <span className="mt-1 block text-[0.93rem] text-muted">{t('İlk hesabı başkası açamasın diye sorulur. Sunucunun günlüğünde yazar:|Asked for so that no stranger makes the first account. The log of the server shows it:|Damit kein Fremder das erste Konto anlegt. Er steht im Protokoll des Servers:')} <code className="code">docker compose logs web</code></span></label>}</>}
        {step === 1 && <><p className="mb-4 text-muted">{t('Yalnız firma adı zorunlu. Diğerlerini bilmiyorsanız sonra tamamlayın.|Only the company name is required. Complete the rest later if you do not have it at hand.|Nur der Firmenname ist Pflicht. Den Rest können Sie später ergänzen.')}</p>
          <SchemaForm plain form={forms.company!} hide={['odetteId', 'ediId', 'ediQualifier', 'labelAgency', 'labelCompanyId']} values={kept.company} errors={errors} onChange={(company) => set({ company })} /></>}
        {step === 2 && (
          <div className="mt-3 grid gap-3 sm:grid-cols-2" role="radiogroup">
            {([[true, Boxes, 'Demo verisiyle|With sample data|Mit Demodaten', 'İki örnek müşteri, parçalar, çağrılar ve yoldaki bir sevkiyat. Her şeyi hemen deneyebilirsiniz.|Two sample customers, parts, call-offs and a shipment on its way. You can try everything at once.|Zwei Beispielkunden, Teile, Abrufe und eine Sendung unterwegs. Sie können sofort alles ausprobieren.'],
              [false, FileBox, 'Boş|Empty|Leer', 'Kendi müşterinizle başlayın. Bir çağrı dosyası bıraktığınızda ortağı ve parçaları ondan çıkarabiliriz.|Start with your own customer. Drop a call-off file and partner and parts can be taken from it.|Beginnen Sie mit Ihrem eigenen Kunden. Aus einer Abrufdatei lassen sich Partner und Teile übernehmen.']] as const).map(([value, I, title, text]) => (
              <button key={String(value)} type="button" role="radio" aria-checked={kept.demo === value} onClick={() => set({ demo: value })} className={`relative rounded-lg border-2 p-4 text-left ${kept.demo === value ? 'border-brand bg-brand-soft/50' : 'border-line hover:border-line-strong'}`}>
                <I className="mb-2 size-6 text-brand-text" />{kept.demo === value && <Check className="absolute top-3 right-3 size-5 text-brand-text" />}
                <span className="block text-[1.08rem] font-semibold">{t(title)}</span><span className="mt-1 block text-muted">{t(text)}</span>
              </button>
            ))}
          </div>
        )}
        {finish.error && !finish.error.fields?.setupCode && <div className="mt-4"><Notice tone="err">{t(finish.error.text)}{finish.error.fields && <ul>{Object.entries(finish.error.fields).map(([k, v]) => <li key={k}><span className="code">{k}</span>: {t(v)}</li>)}</ul>}</Notice></div>}
        <div className="mt-6 flex justify-between">
          {step > 0 ? <Button icon={ArrowLeft} onClick={() => { setErrors(undefined); set({ step: step - 1 }); }}>{t('Geri|Back|Zurück')}</Button> : <span />}
          <Button type="submit" look="primary" busy={finish.isPending} icon={step === 2 ? Check : ArrowRight}>{step === 2 ? t('Kurulumu bitir|Finish the setup|Einrichtung abschließen') : t('Devam|Continue|Weiter')}</Button>
        </div>
      </form>
      <p className="text-center text-[0.93rem] text-muted">{hosted ? t('Bütün veriler kendi sunucunuzda kalır.|All data stays on your own server.|Alle Daten bleiben auf Ihrem eigenen Server.') : t('Bütün veriler bu bilgisayarda kalır.|All data stays on this computer.|Alle Daten bleiben auf diesem Computer.')}</p>
      <LegalFooter />
    </div>
  );
}
