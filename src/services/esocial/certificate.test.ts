// @vitest-environment node
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { createHash, generateKeyPairSync, verify, X509Certificate } from "node:crypto";
import { SignedXml } from "xml-crypto";
import forge from "node-forge";
import { XmlDocument } from "libxml2-wasm";
import {
  ESOCIAL_XMLDSIG,
  assertCertificateMaterialCurrent,
  inspectPkcs12,
  parseEsocialXmlSafely,
  signEsocialXml,
  verifyEsocialXmlSignature,
  type CertificateMaterial,
} from "./certificate";
import {
  makeSyntheticA1,
  SYNTHETIC_CNPJ,
  SYNTHETIC_CPF,
  SYNTHETIC_EVENT_ID,
  SYNTHETIC_PASSWORD,
  syntheticUnsignedXml,
} from "./certificate.test-fixtures";

let material: CertificateMaterial;
beforeAll(async () => {
  material = await inspectPkcs12(makeSyntheticA1().pfx, SYNTHETIC_PASSWORD);
});

describe("eSocial A1 inspection — synthetic certificates only", () => {
  it("checks key pairing, declared ICP A1 profile and CNPJ without pretending trust or authorization", () => {
    expect(material.metadata).toMatchObject({
      type: "A1",
      keyPairMatches: true,
      keyBits: 2048,
      holder: { type: "1", number: SYNTHETIC_CNPJ },
      trustChain: "NOT_VALIDATED",
      revocation: "NOT_CHECKED",
      authorization: "NOT_CHECKED",
    });
    expect(material.privateKeyPem).toContain("PRIVATE KEY");
    expect(JSON.stringify(material)).not.toContain("PRIVATE KEY");
  });
  it("extracts the e-CPF holder from the ICP otherName offset", async () => {
    expect(
      (await inspectPkcs12(makeSyntheticA1({ cpf: true }).pfx, SYNTHETIC_PASSWORD)).metadata.holder
    ).toEqual({ type: "2", number: SYNTHETIC_CPF });
  });
  it("supports an alphanumeric CNPJ with check digits", async () => {
    expect(
      (await inspectPkcs12(makeSyntheticA1({ holder: "12ABC34501DE35" }).pfx, SYNTHETIC_PASSWORD))
        .metadata.holder.number
    ).toBe("12ABC34501DE35");
  });
  it.each([
    [{ expired: true }, "CERTIFICATE_EXPIRED"],
    [{ notYetValid: true }, "CERTIFICATE_EXPIRED"],
    [{ digitalSignature: false }, "CERTIFICATE_KEY_USAGE"],
    [{ ca: true }, "CERTIFICATE_IS_CA"],
    [{ policy: "2.16.76.1.2.3.999" }, "CERTIFICATE_NOT_A1"],
    [{ clientAuth: false }, "CERTIFICATE_TLS_USAGE"],
    [{ holder: "11222333000182" }, "INVALID_CERTIFICATE_HOLDER"],
    [{ noMac: true }, "PKCS12_MAC_REQUIRED"],
    [{ mismatchKey: true }, "CERTIFICATE_KEY_MISMATCH"],
  ] as const)("rejects an invalid certificate profile %j", async (options, code) => {
    await expect(
      inspectPkcs12(makeSyntheticA1(options).pfx, SYNTHETIC_PASSWORD)
    ).rejects.toMatchObject({ code });
  });
  it("rejects wrong password and malformed PKCS12 with a sanitized error", async () => {
    await expect(
      inspectPkcs12(makeSyntheticA1().pfx, "secret-that-must-not-be-echoed")
    ).rejects.toMatchObject({ code: "PKCS12_OPEN_FAILED" });
    await expect(inspectPkcs12(Buffer.from("not a PKCS12"), "secret")).rejects.toThrow(
      "Confira o arquivo e a senha"
    );
  });
  it("bounds file size and attacker-controlled MAC cost before key derivation", async () => {
    await expect(inspectPkcs12(Buffer.alloc(256 * 1024 + 1), "")).rejects.toMatchObject({
      code: "INVALID_PKCS12",
    });
    const fixture = makeSyntheticA1();
    const root = fixture.pfxAsn.value as forge.asn1.Asn1[];
    const mac = root[2].value as forge.asn1.Asn1[];
    mac[2] = forge.asn1.create(
      forge.asn1.Class.UNIVERSAL,
      forge.asn1.Type.INTEGER,
      false,
      "\x7f\xff\xff\xff"
    );
    await expect(
      inspectPkcs12(
        Buffer.from(forge.asn1.toDer(fixture.pfxAsn).getBytes(), "binary"),
        SYNTHETIC_PASSWORD
      )
    ).rejects.toMatchObject({ code: "PKCS12_COST_LIMIT" });
  });
});

describe("eSocial document XMLDSig", () => {
  it("signs and verifies the whole document with one empty URI and one end-user certificate", () => {
    const signed = signEsocialXml(syntheticUnsignedXml(), material);
    expect(signed).toContain('<Reference URI="">');
    expect(signed).toContain(ESOCIAL_XMLDSIG.signature);
    expect(signed).toContain(ESOCIAL_XMLDSIG.digest);
    expect(signed.match(/<X509Certificate>/g)).toHaveLength(1);
    const verified = verifyEsocialXmlSignature(signed, material.certificatePem);
    expect(verified).toMatchObject({
      eventId: SYNTHETIC_EVENT_ID,
      environment: "restricted",
      employer: { type: "1", number: SYNTHETIC_CNPJ },
    });
    expect(verified.authenticatedXml).toContain("<evtMonit");
    expect(verified.authenticatedXml).not.toContain("<Signature");
  });
  it("independently verifies C14N and the RSA signature using libxml2 and Node OpenSSL", () => {
    const document = XmlDocument.fromString(signEsocialXml(syntheticUnsignedXml(), material));
    try {
      const namespaces = { ds: ESOCIAL_XMLDSIG.namespace };
      const signedInfo = document.get("//ds:SignedInfo", namespaces)!;
      const signature = document.get("//ds:SignatureValue", namespaces)!.content;
      expect(
        verify(
          "RSA-SHA256",
          Buffer.from(signedInfo.canonicalizeToString()),
          material.certificatePem,
          Buffer.from(signature, "base64")
        )
      ).toBe(true);
      const digest = document.get("//ds:DigestValue", namespaces)!.content;
      document.get("//ds:Signature", namespaces)!.remove();
      expect(createHash("sha256").update(document.canonicalizeToString()).digest("base64")).toBe(
        digest
      );
    } finally {
      document.dispose();
    }
  });
  it("rejects content tampering and a different expected signer", () => {
    const signed = signEsocialXml(syntheticUnsignedXml(), material);
    expect(() =>
      verifyEsocialXmlSignature(
        signed.replace("<resAso>1</resAso>", "<resAso>2</resAso>"),
        material.certificatePem
      )
    ).toThrow("criptográfica");
    expect(() =>
      verifyEsocialXmlSignature(signed, makeSyntheticA1({ cpf: true }).certificatePem)
    ).toThrow("signatário esperado");
  });
  it("rejects partial references, signature algorithm substitution and duplicate signatures", () => {
    const signed = signEsocialXml(syntheticUnsignedXml(), material);
    expect(() =>
      verifyEsocialXmlSignature(
        signed.replace('URI=""', `URI="#${SYNTHETIC_EVENT_ID}"`),
        material.certificatePem
      )
    ).toThrow("perfil eSocial");
    expect(() =>
      verifyEsocialXmlSignature(
        signed.replace(ESOCIAL_XMLDSIG.signature, "http://www.w3.org/2000/09/xmldsig#rsa-sha1"),
        material.certificatePem
      )
    ).toThrow("perfil eSocial");
    const signature = signed.slice(
      signed.indexOf("<Signature"),
      signed.indexOf("</Signature>") + "</Signature>".length
    );
    expect(() =>
      verifyEsocialXmlSignature(
        signed.replace("</eSocial>", `${signature}</eSocial>`),
        material.certificatePem
      )
    ).toThrow();
  });
  it("rejects wrapping, extra IDs and already-signed input", () => {
    const xml = syntheticUnsignedXml();
    expect(() =>
      signEsocialXml(xml.replace("<ideEvento>", `<ideEvento Id="${SYNTHETIC_EVENT_ID}">`), material)
    ).toThrow("identificadores");
    expect(() =>
      signEsocialXml(
        xml
          .replace("<ideEvento>", '<wrapper xmlns="urn:evil"><ideEvento>')
          .replace("</ideEvento>", "</ideEvento></wrapper>"),
        material
      )
    ).toThrow();
    expect(() => signEsocialXml(signEsocialXml(xml, material), material)).toThrow();
  });
  it.each([
    '<!DOCTYPE eSocial [<!ENTITY xxe SYSTEM "file:///etc/passwd">]><eSocial>&xxe;</eSocial>',
    '<!DOCTYPE eSocial [<!ENTITY x "xx">]><eSocial>&x;</eSocial>',
    '<?xml-stylesheet href="https://example.invalid/xsl"?><eSocial/>',
    "<eSocial><unclosed></eSocial>",
    "<eSocial/><eSocial/>",
    "<eSocial>&undeclared;</eSocial>",
  ])("rejects unsafe or malformed XML without resolving resources", (xml) => {
    expect(() => parseEsocialXmlSafely(xml)).toThrow();
  });
});
describe("validação de cadastro do titular e estrutura de eventos", () => {
  it("não cadastra titular com CPF inválido", async () => {
    await expect(
      inspectPkcs12(makeSyntheticA1({ cpf: true, holder: "00000000000" }).pfx, SYNTHETIC_PASSWORD)
    ).rejects.toMatchObject({ code: "INVALID_CERTIFICATE_HOLDER" });
  });
  it("diferencia certificado expirado e conteúdo ausente ao carregar o material", () => {
    expect(() =>
      assertCertificateMaterialCurrent({
        ...material,
        certificatePem: makeSyntheticA1({ expired: true }).certificatePem,
      })
    ).toThrow("vencido");
    expect(() => assertCertificateMaterialCurrent({ ...material, certificatePem: "" })).toThrow(
      "Material do certificado"
    );
  });
  it("aceita cadeia sintética fora de ordem e retorna só a intermediária para TLS, sem atribuir confiança", async () => {
    const rootKey = forge.pki.rsa.generateKeyPair(2048);
    const intermediateKey = forge.pki.rsa.generateKeyPair(2048);
    const root = forge.pki.certificateFromPem(makeSyntheticA1({ ca: true }).certificatePem);
    root.publicKey = rootKey.publicKey;
    root.setSubject([{ name: "commonName", value: "Test root" }]);
    root.setIssuer(root.subject.attributes);
    root.sign(rootKey.privateKey, forge.md.sha256.create());
    const intermediate = forge.pki.certificateFromPem(makeSyntheticA1({ ca: true }).certificatePem);
    intermediate.serialNumber = "02";
    intermediate.publicKey = intermediateKey.publicKey;
    intermediate.setSubject([{ name: "commonName", value: "Test intermediate" }]);
    intermediate.setIssuer(root.subject.attributes);
    intermediate.sign(rootKey.privateKey, forge.md.sha256.create());
    const leaf = forge.pki.certificateFromPem(material.certificatePem);
    leaf.setIssuer(intermediate.subject.attributes);
    leaf.sign(intermediateKey.privateKey, forge.md.sha256.create());
    const container = forge.pkcs12.toPkcs12Asn1(
      forge.pki.privateKeyFromPem(material.privateKeyPem),
      [leaf, root, intermediate],
      SYNTHETIC_PASSWORD,
      { algorithm: "aes256" }
    );
    const result = await inspectPkcs12(
      Buffer.from(forge.asn1.toDer(container).getBytes(), "binary"),
      SYNTHETIC_PASSWORD
    );
    expect(result.chainPem).toEqual([forge.pki.certificateToPem(intermediate)]);
    expect(result.metadata.trustChain).toBe("NOT_VALIDATED");
  });
  it("exige tamanho e profundidade válidos", () => {
    expect(() => parseEsocialXmlSafely("")).toThrow("vazio");
    expect(() => parseEsocialXmlSafely("<a>".repeat(65) + "</a>".repeat(65))).toThrow("estrutura");
  });
  it("recusa evento com identificação, ambiente, empregador ou estrutura inválidos", () => {
    const xml = syntheticUnsignedXml();
    for (const [input, message] of [
      ["<evento/>", "Raiz"],
      [xml.replace(SYNTHETIC_EVENT_ID, ""), "Identificador"],
      [xml.replace("<tpAmb>2", "<tpAmb>3"), "Ambiente"],
      [xml.replace("<tpInsc>1", "<tpInsc>3"), "Tipo de inscrição"],
      [xml.replace("<ideEvento>", "<ideEvento><Signature/>"), "filha direta"],
    ])
      expect(() => signEsocialXml(input, material)).toThrow(message);
  });
});

describe("Perfil do titular e integridade do material sintético A1", () => {
  const a = forge.asn1;
  const seq = (...nodes: forge.asn1.Asn1[]) =>
    a.create(a.Class.UNIVERSAL, a.Type.SEQUENCE, true, nodes);
  const field = (type: forge.asn1.Type, value: string) =>
    a.create(a.Class.UNIVERSAL, type, false, value);
  const der = (node: forge.asn1.Asn1) => a.toDer(node).getBytes();
  const cnpj = field(a.Type.UTF8, SYNTHETIC_CNPJ);
  const holder = (...values: forge.asn1.Asn1[]) =>
    a.create(a.Class.CONTEXT_SPECIFIC, 0, true, [
      field(a.Type.OID, a.oidToDer("2.16.76.1.3.3").getBytes()),
      a.create(a.Class.CONTEXT_SPECIFIC, 0, true, values),
    ]);
  function inspectExtension(id: string, value: forge.asn1.Asn1) {
    const cert = forge.pki.certificateFromPem(material.certificatePem);
    const key = forge.pki.privateKeyFromPem(material.privateKeyPem);
    cert.setExtensions(
      cert.extensions.map((ext) => (ext.id === id ? { id, value: der(value) } : ext))
    );
    cert.sign(key, forge.md.sha256.create());
    const pfx = forge.pkcs12.toPkcs12Asn1(key, cert, SYNTHETIC_PASSWORD, {
      algorithm: "aes256",
      count: 64,
    });
    return inspectPkcs12(Buffer.from(der(pfx), "binary"), SYNTHETIC_PASSWORD);
  }

  afterEach(() => vi.restoreAllMocks());

  it("recusa uma política cujo identificador não é um OID", async () => {
    await expect(inspectExtension("2.5.29.32", seq(seq(cnpj)))).rejects.toMatchObject({
      code: "INVALID_CERTIFICATE_POLICY",
    });
  });
  it.each([
    ["valores ambíguos", seq(holder(seq(cnpj, cnpj))), "INVALID_CERTIFICATE_HOLDER"],
    ["tipo incompatível", seq(holder(field(a.Type.INTEGER, "\x01"))), "INVALID_CERTIFICATE_HOLDER"],
    ["mais de um titular", seq(holder(cnpj), holder(cnpj)), "CERTIFICATE_HOLDER_MISSING"],
  ] as const)("recusa otherName com %s", async (_, value, code) => {
    await expect(inspectExtension("2.5.29.17", value)).rejects.toMatchObject({ code });
  });
  it("lê o CNPJ encapsulado em octetos DER sem declarar confiança", async () => {
    const inspected = await inspectExtension(
      "2.5.29.17",
      seq(holder(field(a.Type.OCTETSTRING, der(cnpj))))
    );
    expect(inspected.metadata).toMatchObject({
      holder: { type: "1", number: SYNTHETIC_CNPJ },
      trustChain: "NOT_VALIDATED",
    });
  });
  it("recusa pacote que contém o certificado sem a chave privada", async () => {
    const cert = forge.pki.certificateFromPem(material.certificatePem);
    const pfx = forge.pkcs12.toPkcs12Asn1(null, cert, SYNTHETIC_PASSWORD, {
      count: 64,
      algorithm: "aes256",
    });
    await expect(
      inspectPkcs12(Buffer.from(der(pfx), "binary"), SYNTHETIC_PASSWORD)
    ).rejects.toMatchObject({ code: "INVALID_PKCS12_CONTENT" });
  });
  it("não aceita chave de outro algoritmo ou de outro par no carregamento", () => {
    const ec = generateKeyPairSync("ec", { namedCurve: "prime256v1" }).privateKey;
    const other = generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey;
    for (const [key, code] of [
      [ec, "CERTIFICATE_KEY_TYPE"],
      [other, "CERTIFICATE_KEY_MISMATCH"],
    ] as const) {
      const privateKeyPem = key.export({ type: "pkcs8", format: "pem" }).toString();
      expect(() => assertCertificateMaterialCurrent({ ...material, privateKeyPem })).toThrow(
        expect.objectContaining({ code })
      );
    }
  });
  it("exige que o provedor informe o tamanho da chave pública RSA", () => {
    const key = new X509Certificate(material.certificatePem).publicKey;
    vi.spyOn(key, "asymmetricKeyDetails", "get").mockReturnValue(undefined);
    vi.spyOn(X509Certificate.prototype, "publicKey", "get").mockReturnValue(key);
    expect(() => assertCertificateMaterialCurrent(material)).toThrow(
      expect.objectContaining({ code: "CERTIFICATE_KEY_SIZE" })
    );
  });
});

describe("Validação independente da resposta do verificador XML", () => {
  afterEach(() => vi.restoreAllMocks());

  it("exige que o verificador devolva a referência autenticada", () => {
    const signed = signEsocialXml(syntheticUnsignedXml(), material);
    vi.spyOn(SignedXml.prototype, "getSignedReferences").mockReturnValueOnce([]);
    expect(() => verifyEsocialXmlSignature(signed, material.certificatePem)).toThrow(
      "Referência de assinatura inválida"
    );
  });
  it("exige digest SHA-256 completo mesmo se o provedor declarar sucesso", () => {
    const signed = signEsocialXml(syntheticUnsignedXml(), material);
    const provider: { checkSignature(xml: string): boolean } = SignedXml.prototype;
    vi.spyOn(provider, "checkSignature").mockReturnValueOnce(true);
    vi.spyOn(SignedXml.prototype, "getSignedReferences").mockReturnValueOnce([
      syntheticUnsignedXml(),
    ]);
    const incomplete = signed.replace(/<DigestValue>[^<]+/, "<DigestValue>AA==");
    expect(() => verifyEsocialXmlSignature(incomplete, material.certificatePem)).toThrow(
      "DigestValue SHA-256 inválido"
    );
  });
  it("não expõe detalhes de falha interna do provedor", () => {
    const signed = signEsocialXml(syntheticUnsignedXml(), material);
    vi.spyOn(SignedXml.prototype, "loadSignature").mockImplementationOnce(() => {
      throw new Error("erro interno sintético");
    });
    expect(() => verifyEsocialXmlSignature(signed, material.certificatePem)).toThrow(
      expect.objectContaining({
        code: "XML_SIGNATURE_INVALID",
        message: "Falha na verificação criptográfica da assinatura.",
      })
    );
  });
});
