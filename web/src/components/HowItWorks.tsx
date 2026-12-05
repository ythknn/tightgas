export function HowItWorks({ onStory }: { onStory: () => void }) {
  return (
    <section className="how" aria-labelledby="how-title">
      <div className="how-head">
        <h2 id="how-title">Nasıl çalışır</h2>
        <button type="button" className="quiet dark" onClick={onStory}>
          Neden gerekli? Hikâyeyi izle
        </button>
      </div>

      <ol className="steps">
        <li>
          <h3>Gereken gazı ölçer</h3>
          <p>
            İşlem gönderilmeden hemen önce zincirde deneme olarak çalıştırılır. Böylece gerçekten ne kadar gaz
            istediği öğrenilir.
          </p>
        </li>
        <li>
          <h3>Limiti ihtiyaca göre koyar</h3>
          <p>
            Gaz limiti bu ihtiyaca yakın tutulur, üstüne yaklaşık 20 bin gazlık kasko ek yükü eklenir. İşlemle
            birlikte küçük bir prim kasaya gider. Prim işlem türüne göre fiyatlanır; demodaki mint için gaz başına 2
            gwei.
          </p>
        </li>
        <li>
          <h3>Yetmezse ücreti geri öder</h3>
          <p>
            Gaz yeterse işlem normal gerçekleşir. Yetmezse işlem geri alınır ve ödenen gaz ücreti aynı işlemde
            kasadan sana döner. Kasko yalnızca gaz ihtiyacı önceden kestirilebilen işlem türlerini kapsar.
          </p>
        </li>
      </ol>

      <div className="how-grid">
        <div>
          <h3>Bu demoda nasıl denenir</h3>
          <ol className="usage">
            <li>Sayfa açılınca tarayıcında bir demo cüzdanı kurulur. Eklenti ya da kayıt gerekmez.</li>
            <li>Üstteki “1 MON al” ile bedava testnet MON iste. Birkaç saniyede gelir.</li>
            <li>
              Bir işlem büyüklüğü seç. “Normal gönder” ve “Kaskolu gönder” ile aynı işlemi iki limitle gönder; her
              biri için bir fiş basılır.
            </li>
            <li>“İadeyi dene” işleme bilerek az gaz verir. Fiş, ücretin kasadan geri geldiğini gösterir.</li>
            <li>Gaz fişinde ana ağdaki kendi işleminin hash'ini yapıştır, ne kadar fazla ödediğini gör.</li>
            <li>İstersen kasaya MON yatır, defterde primleri ve iadeleri izle, payını geri çek.</li>
          </ol>
        </div>
        <div>
          <h3>Kim ne kazanır</h3>
          <dl className="roles">
            <dt>İşlem gönderen</dt>
            <dd>Kullanmayacağı gaza para ödemez. Gaz yetmezse kaybı kasadan karşılanır.</dd>
            <dt>Kasaya MON yatıran</dt>
            <dd>
              Karşılığında tgMON alır. Primler kasada kalır, iadeler oradan çıkar; aradaki fark yatıranlarındır.
            </dd>
          </dl>
          <p className="how-note">
            Her şey Monad testnet'inde, değeri olmayan test MON'u ile çalışır. Gaz fişi ise ana ağı yalnızca okur.
          </p>
        </div>
      </div>
    </section>
  );
}
