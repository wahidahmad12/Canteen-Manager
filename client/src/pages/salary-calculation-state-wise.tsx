import { Layout } from "@/components/layout";

const PAGE_URL = `${import.meta.env.BASE_URL}salary-calculation-state-wise.html`;

export default function SalaryCalculationStateWise() {
  return (
    <Layout>
      <iframe
        src={PAGE_URL}
        title="Salary Calculation State Wise"
        className="w-full border-0 rounded-lg bg-background"
        style={{ height: "calc(100vh - 8rem)", minHeight: 720 }}
        data-testid="iframe-salary-calculation-state-wise"
      />
    </Layout>
  );
}
