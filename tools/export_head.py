"""Exports a compact GNM head for the browser: web/data/head.bin + head.json.

  python3 export_head.py <gnm_head.npz> <landmark metadata.json> <out dir>

Standard library only (no NumPy). Keeps the mean head, the triangles (minus the
eye shells), per-vertex part colours, the first identity components and the
first expression components of each face region. Each region's expression basis
only moves that region's vertices, so it is stored for those vertices alone.
Basis values are int16 with one float32 scale per component.
"""
import array
import json
import os
import sys

from npz_read import Npz

# Expression components kept per region (Google orders each region's basis by importance).
KEEP_EXPRESSION = {'left_eye_region': 24, 'right_eye_region': 24, 'lower_face_region': 72, 'tongue': 32}
KEEP_IDENTITY = 24
COLOURS = [  # (group, RGB); later entries win
    ('skin', (206, 198, 214)),
    ('mouth_sock', (70, 30, 44)),
    ('gums', (196, 96, 104)),
    ('tongue', (240, 84, 132)),
    ('teeth', (240, 236, 226)),
    ('scleras', (238, 238, 236)),
    ('irises', (70, 96, 120)),
    ('pupils', (12, 12, 14)),
]


def main(npz_path, metadata_path, out_dir):
  z = Npz(npz_path)
  shape, template = z.numeric('template_vertex_positions')
  num_vertices = shape[0]
  group_names = z.strings('vertex_group_names')
  _, groups = z.numeric('vertex_groups')

  def group(name):
    i = group_names.index(name)
    return [v for v in range(num_vertices) if groups[i * num_vertices + v] > 0.5]

  def group_mask(name):
    m = bytearray(num_vertices)
    for v in group(name):
      m[v] = 1
    return m

  out = bytearray()
  layout = {}

  def put(key, arr, count_shape):
    while len(out) % 4:
      out.append(0)
    layout[key] = {'offset': len(out), 'type': arr.typecode, 'shape': count_shape}
    out.extend(arr.tobytes())

  put('template', template, [num_vertices, 3])

  # Triangles without the transparent eye shells (they hide the eyes when drawn opaque).
  _, tris = z.numeric('triangles')
  shells = group_mask('eye_exteriors')
  kept = array.array('H')
  for t in range(len(tris) // 3):
    a, b, c = tris[3 * t], tris[3 * t + 1], tris[3 * t + 2]
    if shells[a] and shells[b] and shells[c]:
      continue
    kept.extend((a, b, c))
  put('triangles', kept, [len(kept) // 3, 3])

  colours = array.array('B', bytes(3 * num_vertices))
  for name, rgb in COLOURS:
    for v in group(name):
      colours[3 * v:3 * v + 3] = array.array('B', rgb)
  put('colours', colours, [num_vertices, 3])

  def quantise(values):
    peak = max(abs(x) for x in values) or 1.0
    scale = peak / 32767.0
    return scale, array.array('h', (int(round(x / scale)) for x in values))

  # Identity: first components, all vertices.
  _, identity = z.numeric('vertex_identity_basis')
  stride = num_vertices * 3
  scales = array.array('f')
  data = array.array('h')
  for k in range(KEEP_IDENTITY):
    s, q = quantise(identity[k * stride:(k + 1) * stride])
    scales.append(s)
    data.extend(q)
  put('identity_scales', scales, [KEEP_IDENTITY])
  put('identity', data, [KEEP_IDENTITY, num_vertices, 3])
  del identity

  # Expression: per region, its vertices only.
  names = z.strings('expression_names')
  _, expression = z.numeric('expression_basis')
  regions = []
  for region, keep in KEEP_EXPRESSION.items():
    comps = [i for i, n in enumerate(names) if n.rsplit('_', 1)[0] == region][:keep]
    touched = set()
    for k in comps:
      base = k * stride
      for v in range(num_vertices):
        o = base + 3 * v
        if expression[o] or expression[o + 1] or expression[o + 2]:
          touched.add(v)
    verts = array.array('H', sorted(touched))
    scales = array.array('f')
    data = array.array('h')
    for k in comps:
      base = k * stride
      values = array.array('f')
      for v in verts:
        values.extend(expression[base + 3 * v:base + 3 * v + 3])
      s, q = quantise(values)
      scales.append(s)
      data.extend(q)
    put(f'{region}_vertices', verts, [len(verts)])
    put(f'{region}_scales', scales, [len(comps)])
    put(f'{region}_basis', data, [len(comps), len(verts), 3])
    regions.append({'name': region, 'components': len(comps), 'vertices': len(verts),
                    'source_indices': comps})
    print(f'{region}: {len(comps)} components over {len(verts)} vertices')
  del expression

  metadata = json.load(open(metadata_path))
  task = metadata['signatures'][0]['tasks'][0]['landmarks']
  landmark_vertices = array.array('H', task['landmark_indices'])
  put('landmark_vertices', landmark_vertices, [len(landmark_vertices)])
  tongue = set(group('tongue'))
  roi = metadata['roi_info']

  def vertex(v):
    return [round(template[3 * v + i], 6) for i in range(3)]

  lips = group('upper_lip') + group('lower_lip')
  key_vertices = {
      'tongue_tip': max(tongue, key=lambda v: template[3 * v + 2]),
      'nose_tip': max(group('nose_region'), key=lambda v: template[3 * v + 2]),
      'mouth_left': min(lips, key=lambda v: template[3 * v]),
      'mouth_right': max(lips, key=lambda v: template[3 * v]),
      'upper_lip_mid': min(group('upper_lip'), key=lambda v: abs(template[3 * v]) - template[3 * v + 2]),
      'lower_lip_mid': min(group('lower_lip'), key=lambda v: abs(template[3 * v]) - template[3 * v + 2]),
  }
  info = {
      'source': 'Google GNM Head v4.0 (Apache-2.0), exported by tools/export_head.py',
      'vertices': num_vertices,
      'layout': layout,
      'regions': regions,
      'identity_components': KEEP_IDENTITY,
      'landmark_is_tongue': [int(v in tongue) for v in task['landmark_indices']],
      'roi': {'size': [roi['roi_size']['width'], roi['roi_size']['height']],
              'expansion': roi['expansion_factor']},
      'key_vertices': {k: {'index': v, 'rest': vertex(v)} for k, v in key_vertices.items()},
  }
  os.makedirs(out_dir, exist_ok=True)
  with open(os.path.join(out_dir, 'head.bin'), 'wb') as f:
    f.write(out)
  with open(os.path.join(out_dir, 'head.json'), 'w') as f:
    json.dump(info, f)
  print(f'head.bin {len(out) / 1e6:.2f} MB, {len(kept) // 3} triangles')


if __name__ == '__main__':
  main(*sys.argv[1:4])
