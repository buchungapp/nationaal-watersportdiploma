import Balancer from "react-wrap-balancer";
import { retrieveLocations } from "../../vaarlocaties/_lib/retrieve-locations";
import { CashbackFormClient } from "./cashback-form-client";

export default async function CashbackForm() {
  const locations = await retrieveLocations();

  return (
    <section className="flex flex-col items-center gap-8 bg-branding-light sm:px-4 lg:px-16 pt-20 pb-4 sm:pb-20 rounded-t-[3rem] rounded-b-xl sm:rounded-b-[3rem] w-full">
      <div className="flex flex-col gap-4">
        <h2 className="font-bold text-white text-3xl sm:text-4xl text-center">
          Vraag je cashback aan
        </h2>
        <p className="max-w-2xl text-white text-center">
          <Balancer>
            Let op: je vult het formulier <strong>per deelnemer</strong> in.
            Zorg dat je je boekingsnummer van je zeilkamp of zeilcursus voor
            2026 en een kopie van je CWO-diploma uit 2025 bij de hand hebt.
          </Balancer>
        </p>
      </div>
      <CashbackFormClient locations={locations} />
    </section>
  );
}
